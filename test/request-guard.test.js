// Local servers must ignore requests a web page makes on the user's behalf, and never pass a raw key to a shell.
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { serve } from '../dist/core/trace/serve.js';
import { serveCollector } from '../dist/core/trace/collector.js';
import { startWebServer } from '../dist/core/web/server.js';
import { runRequirement } from '../dist/core/trace/triggers.js';
import { loadTraceConfig } from '../dist/core/trace/config.js';

/** Raw request: fetch() refuses to set Host. */
function send(port, { method = 'POST', path = '/run', headers = {}, body } = {}) {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      res.resume();
      res.on('end', () => ok(res.statusCode));
    });
    req.on('error', fail);
    req.end(body);
  });
}

function repo() {
  const root = mkdtempSync(join(tmpdir(), 'rtm-guard-'));
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(root, 'docs', 'requirements.md'), '- [ ] PROJ-1 Login');
  writeFileSync(join(root, 'suite.cjs'), "require('node:fs').writeFileSync('ran.json', JSON.stringify(process.argv.slice(2)));");
  writeFileSync(join(root, 'acp-trace.json'), JSON.stringify({
    scopes: [{ requirements: [{ type: 'markdown', path: 'docs/requirements.md' }], tests: [{ tech: 'playwright', globs: ['e2e/*.spec.ts'], command: 'node suite.cjs' }] }],
  }));
  return root;
}

async function withServer(opts, use) {
  const root = repo();
  const server = await serve(join(root, 'acp-trace.json'), root, { port: 0, ...opts });
  try {
    await use(server.address().port, root);
  } finally {
    server.closeAllConnections?.();
    await new Promise((ok) => server.close(ok));
  }
}

const INJECTIONS = ['X"&ECHO.>PWNED&"', 'X";ECHO>PWNED;"', 'X$(ECHO>PWNED)', 'X`ECHO>PWNED`', 'X%PATH%', 'X\nECHO>PWNED', 'X\\', 'Xʺ', ''.padEnd(201, 'A')];

test('serve: a key with shell characters is refused and nothing runs', async () => {
  await withServer({}, async (port, root) => {
    for (const key of INJECTIONS) {
      assert.equal(await send(port, { path: `/run?key=${encodeURIComponent(key)}` }), 400, JSON.stringify(key));
    }
    assert.equal(existsSync(join(root, 'PWNED')), false);
    assert.equal(existsSync(join(root, 'ran.json')), false);
  });
});

test('runRequirement: refuses an unsafe key for callers other than the portal', async () => {
  const root = repo();
  await assert.rejects(runRequirement(loadTraceConfig(join(root, 'acp-trace.json')), root, 'X"&ECHO.>PWNED&"'), /requirement key/);
  assert.equal(existsSync(join(root, 'PWNED')), false);
});

test('serve: a normal key still reaches the suite as one argument', async () => {
  await withServer({}, async (port, root) => {
    assert.equal(await send(port, { path: '/run?key=proj-1' }), 200);
    assert.deepEqual(JSON.parse(readFileSync(join(root, 'ran.json'), 'utf8')), ['--grep', '@PROJ-1']);
  });
});

test('serve: POST from another site is refused, same-origin and non-browser callers work', async () => {
  await withServer({}, async (port) => {
    const own = `127.0.0.1:${port}`;
    for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, { origin: 'http://127.0.0.1:1' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }]) {
      assert.equal(await send(port, { headers }), 403, JSON.stringify(headers));
    }
    for (const headers of [{}, { origin: `http://${own}` }, { 'sec-fetch-site': 'same-origin', origin: `http://${own}` }]) {
      assert.equal(await send(port, { headers }), 200, JSON.stringify(headers));
    }
  });
});

test('serve: without a token an unknown host name is refused, also for reads (DNS rebinding)', async () => {
  await withServer({}, async (port) => {
    const status = (host) => send(port, { method: 'GET', path: '/api/report', headers: { host } });
    for (const host of ['evil.example', `evil.example:${port}`, 'localhost.evil.example', '127.0.0.1.evil.example', 'a b']) assert.equal(await status(host), 403, host);
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, '192.168.1.5:8787', 'acp-trace:8787', 'host.docker.internal:8787']) assert.equal(await status(host), 200, host);
  });
});

test('serve --token: a proxy host name works, another site is still refused', async () => {
  await withServer({ token: 's3cret' }, async (port) => {
    const auth = { authorization: 'Bearer s3cret', host: 'trace.example.com' };
    assert.equal(await send(port, { headers: auth }), 200);
    assert.equal(await send(port, { headers: { ...auth, origin: 'https://trace.example.com' } }), 200);
    assert.equal(await send(port, { headers: { ...auth, origin: 'https://evil.example' } }), 403);
  });
});

test('web wizard: another site cannot write .env, the wizard page can', async () => {
  const baseDir = mkdtempSync(join(tmpdir(), 'web-guard-'));
  const web = await startWebServer({ baseDir, port: 0 });
  const post = (headers) => send(web.port, { path: '/api/env', headers: { 'content-type': 'text/plain', ...headers }, body: '{"JIRA_EMAIL":"a@b.c"}' });
  try {
    assert.equal(await post({ origin: 'https://evil.example' }), 403);
    assert.equal(await post({ host: 'evil.example', origin: 'http://evil.example' }), 403);
    assert.equal(existsSync(join(baseDir, '.env')), false);
    assert.equal(await post({ origin: web.url }), 200);
  } finally {
    await web.close();
  }
});

test('collector: another site cannot post a report', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'col-guard-'));
  const server = await serveCollector({ port: 0, host: '127.0.0.1', dir });
  const body = JSON.stringify({ project: 'p', generatedAt: '2026-01-01T00:00:00Z', git: {}, requirements: [], stats: {} });
  const post = (headers) => send(server.address().port, { path: '/ingest', headers, body });
  try {
    assert.equal(await post({ origin: 'https://evil.example' }), 403);
    assert.equal(await post({ host: 'evil.example' }), 403);
    assert.equal(await send(server.address().port, { method: 'GET', path: '/api/projects', headers: { host: 'evil.example' } }), 403);
    assert.equal(await post({}), 200);
  } finally {
    await new Promise((ok) => server.close(ok));
  }
});
