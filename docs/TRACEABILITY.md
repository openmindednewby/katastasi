# Requirements Traceability (RTM)

Link your tests to your requirements and know — **at a specific git commit** — which requirements
actually hold true. `acp trace` pulls a requirement list, scans your test sources for the keys they
cover, ingests the test results, and emits a living report (markdown + HTML) you can commit, fold into
an existing doc, or publish to Confluence / Jira.

```
requirements (Jira / roadmap / Confluence / markdown) ─┐
test sources  (what claims to cover each key)          ├─►  join @ git commit  ─►  report
test results  (JUnit / TRX — does it pass?)            ─┘
```

## The join key

Everything keys off a stable **requirement key** — by default a Jira issue key (`PROJ-123`). Override
the pattern with `keyPattern` in the config (any regex, e.g. `REQ-\d+` or `#\d+`).

## States

| State | Meaning |
|-------|---------|
| ✅ **verified** | a test references it **and** every referencing test that ran passed |
| ❌ **failing** | referencing tests exist and at least one failed |
| 🧪 **unverified** | referenced by a test, but no result was ingested (not run / skipped-only) |
| 📋 **specified** | the requirement exists but **no** test references it |
| ⚠️ **drift** | declared *done* in the source, but not verified — *"done" may not be true* |
| ⏳ **stale** | has a result, but it predates the covering test files or the current commit — *re-run to confirm the green* |
| 👻 **orphan test** | a test tags a key that has no matching requirement |

## Quick start

```bash
acp trace init --project "My Product"        # autodetects your test frameworks + a requirements source
acp trace serve                              # open the portal: live dashboard + a Run button
# …or headless:
acp trace --config acp-trace.json --run      # (re)run the suites, trace, save a run, flag regressions
```

`acp trace init` scans the repo (Playwright/Jest/Vitest/node:test/xUnit), guesses each suite's run
command + result paths, finds a requirements source (or creates `docs/requirements.md`), and writes a
ready `acp-trace.json`. Override with `--jira-epic`, `--markdown`, `--roadmap`, `--confluence-page`, or
`--template` for a plain template.

## Linking tests to requirements (hybrid)

You can use either or both:

**1. Inline tags** — local to the test, survive refactors:

```ts
// Playwright / Jest / Vitest / node:test
test('user can log in @PROJ-123', async () => { /* … */ });
it('logs out', () => { /* @req PROJ-124 */ });
```

```csharp
// xUnit
[Fact]
[Trait("req", "PROJ-125")]
public void Token_is_revoked_on_logout() { /* … */ }
```

Recognised forms: `@PROJ-123`, `@req PROJ-123`, `@covers PROJ-123`, and `[Trait("req","PROJ-123")]`.

**2. A mapping file** — zero test changes, central (drifts over time, so prefer tags long-term):

```yaml
# traceability.yml
PROJ-123:
  - e2e/login.spec.ts
  - src/auth/login.test.ts
PROJ-125: Services/Auth.Tests/TokenTests.cs
```

(JSON works too: `{ "PROJ-123": ["e2e/login.spec.ts"] }`.)

## Test results

Point `results` at the JUnit XML / TRX your runners already emit. Keys are read from each test's
name/classname (so an inline `@KEY` flows straight through). Examples:

- **Playwright** — `reporter: [['junit', { outputFile: 'e2e/results/junit.xml' }]]`
- **Jest** — `jest-junit` → `coverage/junit.xml`
- **Vitest** — `--reporter=junit --outputFile=results/junit.xml`
- **dotnet** — `dotnet test --logger "trx;LogFileName=results.trx"`

Without results a referenced requirement is **🧪 unverified**; with a passing result it becomes
**✅ verified**.

## Config — `acp-trace.json`

```jsonc
{
  "project": "My Product",
  "keyPattern": "[A-Z][A-Z0-9]+-\\d+",   // optional; default = Jira keys
  "repoDir": ".",                          // globs + git resolve against this (relative to the config)
  "scopes": [
    {
      "name": "auth",
      "requirements": [
        { "type": "jira-epic", "epic": "PROJ-100", "recursive": true },
        { "type": "roadmap-html", "path": "docs/roadmap.html" },
        { "type": "confluence-page", "pageId": "123456" },
        { "type": "markdown", "path": "docs/requirements.md" }
      ],
      "tests": [
        { "tech": "playwright", "globs": ["e2e/**/*.spec.ts"], "command": "npx playwright test", "results": ["e2e/results/*.xml"] },
        { "tech": "jest", "globs": ["src/**/*.test.ts"], "command": "npx jest", "results": ["coverage/junit.xml"] },
        { "tech": "xunit", "globs": ["Services/**/*Tests.cs"], "command": "dotnet test --logger trx", "results": ["Services/**/TestResults/*.trx"] }
      ],
      "mapping": "docs/traceability.yml",
      "code": ["src/**/*.ts", "Services/**/*.cs"]
    }
  ],
  "history": { "dir": "runs", "keep": 100 },
  "portal": { "port": 8787 },
  "output": { "markdown": "docs/RTM.md", "html": "docs/rtm.html", "json": "docs/rtm.json", "post": "https://rtm.acme.com/ingest" },
  "publish": {
    "roadmap": { "path": "docs/roadmap.md", "sectionId": "rtm" },
    "confluence": { "pageId": "67890", "title": "Requirements Verification" },
    "jira": { "verifiedLabel": "verified" }
  },
  "notify": { "webhook": "https://hooks.slack.com/services/…", "on": "regression" }
}
```

**Scopes** let one config span many epics / products / orgs — each scope picks its own requirement
source(s). Requirements from all scopes are merged by key. Use `name` to label where each came from.

### Requirement sources

| `type` | Needs | Notes |
|--------|-------|-------|
| `jira-epic` | `JIRA_*` creds in `.env` | epic's children are the requirements; `recursive` adds sub-tasks; `includeEpic` adds the epic; `doneStatuses` overrides which statuses count as done |
| `roadmap-html` | a local HTML file | best with `data-req="KEY" data-title="…" data-status="…" data-complete="true"` attributes; falls back to parsing visible text |
| `confluence-page` | `CONFLUENCE_*` creds | page body is converted to markdown and parsed (write the spec as a table or checklist) |
| `markdown` | a local file | a table (`\| KEY \| Title \| Status \|`) or a checklist (`- [x] KEY Title`) |
| `github-issues` | `repo` (+ `GITHUB_TOKEN` if private/rate-limited) | issues → requirements keyed `GH-<n>` (configurable `keyPrefix`); open/closed → declared status; filter by `label`/`milestone`; PRs skipped. Tag tests `@GH-123`. |
| `gitlab-issues` | `project` (+ `GITLAB_TOKEN` if private) | issues → requirements keyed `GL-<iid>`; `opened`/`closed`; filter by `label`. Tag tests `@GL-7`. |
| `command` | any script | **bring your own source** — runs `command`; its stdout is parsed as JSON (`[{key,title,status?,complete?,url?}]`) or markdown. Wire a DB / CSV / internal API with zero forking. |

**Bring your own source.** The `command` source is the extension point: point it at any script (`node`,
`python`, a shell one-liner) that prints your requirements as JSON or markdown — no need to fork the
tool. Likewise `output.post` sends results to any sink you run. **Stack profiles** scaffold a starting
config: `acp trace init --profile github | gitlab | jira | confluence | markdown | command`.

## Outputs & publishing

- `output.markdown` / `.html` / `.json` — written every run (your local "session file" storage). The
  **HTML** is a self-contained, filterable dashboard (open it, commit it, or serve it).
- `output.post` — POST the full report JSON to **your own server** (a string URL, or `{ url, headers }`
  for auth). No Jira/Confluence needed; override per-run with `--post <url>`. This is how you store
  results centrally on infrastructure you control.
- `publish.roadmap` — folds the report into an existing markdown doc **between markers**
  (`<!-- acp:trace:start rtm -->…<!-- acp:trace:end rtm -->`), idempotently, leaving the rest untouched.
  Override per-run with `--roadmap <path> --section <id>`.
- `publish.confluence` — `acp trace --publish-confluence` updates that Confluence page in place
  (markdown → storage format, version bumped).
- `publish.jira.verifiedLabel` — `acp trace --stamp-jira` adds that label to every **verified** Jira
  issue and removes it from issues that are no longer verified (only touches `jira-epic` requirements;
  other labels are left intact). From the portal: `POST /run?stamp=1`.

## Re-run on demand, history & regressions

Give a test group a `command` and `acp trace --run` will **execute it** (regenerating its JUnit/TRX)
before tracing — so a run reflects the code as it is *right now*. Without `--run`, the tool just
ingests whatever result files already exist (e.g. from CI).

When `history` is configured, every run is saved as a **git-stamped JSON snapshot** in `runs/`, and the
current run is **diffed against the previous one** (or a named `history.baseline`). Requirements whose
state got worse — e.g. `verified → failing` — are reported as **⛔ regressions** (and the inverse as
improvements). That's your regression check across commits.

```bash
acp trace --run                       # run suites → trace → save snapshot → diff vs last run
acp trace --no-save                   # trace without recording history
acp trace --no-compare                # skip the diff
```

## The portal (`acp trace serve`)

A built-in, dependency-free web portal — live dashboard + a **Run** button + run history + the
regression banner — and a small HTTP API so anything can trigger a run.

```bash
acp trace serve --config acp-trace.json --port 8787   # http://127.0.0.1:8787
```

| Route | Purpose |
|-------|---------|
| `GET /` | the live dashboard (Run button, history, regression banner) |
| `GET /api/report` | the current report as JSON |
| `GET /api/runs` | recent run snapshot filenames |
| `GET /events` | Server-Sent Events stream; emits `running` / `output` (live command lines) / `done` during a triggered run, and `changed` when the report changes |
| `POST /run` | trigger a run. `?run=1` executes the suites; `?key=PROJ-1` runs only that requirement's tagged tests; `?suite=playwright` runs just that suite; `?publish=1` updates Confluence. Writes the configured outputs + roadmap section. |

**Trigger tests from the dashboard.** With a `command` set per test group, the **Run** button (tick
"execute test suites") runs every suite. For finer control, each requirement row has a **▶** that runs
only *its* tagged tests (`--grep "@KEY"` / `-t` / `--filter`), and the toolbar has a **▶ per suite**.
A per-requirement run is surgical: result files are snapshotted, the filtered run is read for that one
key, the files are restored, and only that key's row updates — siblings are untouched. (Running is
disabled on the read-only team dashboard.)

**Who may call it.** Requests that another site makes from the browser get 403. Without `--token` the portal answers
only to `localhost`, IP addresses, single-label names (`acp-trace`), `*.internal` and the `--host` value; set `--token`
to serve it under a domain. A `key` may hold letters, digits, spaces and `. _ - # / : @ +`; anything else gets 400.

While a triggered run executes, a **live panel** streams the command's output over SSE and the dashboard
reloads when it finishes — so you watch the tests run from the browser. (The portal runs commands
asynchronously, so the server stays responsive during a run.)

The dashboard **auto-refreshes**: it subscribes to `/events` and reloads whenever the report changes —
from a `POST /run` (even one triggered by n8n/CI), a `--watch` re-trace, or a read-only `--pull`. Add
`--watch` to re-trace on an interval (default 5s) so the page tracks result files as they update:
`acp trace serve --watch`.

It also has depth: each requirement row **expands** to the tests covering it (file:line + how they're
linked), the toolbar shows a **coverage-trend sparkline** across recent runs, and every entry in the
**History** list is a permalink (`GET /runs/<snapshot>`) to that past run's dashboard. Cap stored runs
with `history.keep` (e.g. `100`) — older snapshots are pruned on save.

**Deploy it as an always-on service** (local-first, storage stays on each machine) via
[`docker-compose.trace.yml`](../docker-compose.trace.yml): a **per-person local service** (`acp-trace`,
live, private) and/or a **team git-backed read-only dashboard** (`acp trace serve --read-only --pull`,
shows the latest *committed* run, `git pull`s on an interval). See
[DEPLOY.md → always-on service](DEPLOY.md#run-the-rtm-portal-as-an-always-on-service).

Read-only mode flags: `acp trace serve --read-only [--pull] [--pull-interval 60]`.

To eyeball the dashboard without a real repo, generate sample dashboards (`node scripts/preview-rtm.mjs`)
and follow [docs/VISUAL_QA.md](VISUAL_QA.md).

## Trigger it from anywhere

Same engine, four front doors — all honour the same config:

- **Portal** — the Run button (`POST /run`).
- **CLI / CI** — `acp trace --run --fail-on regression` as a pipeline step.
- **Agent (MCP)** — the `requirements_trace` tool with `run: true`.
- **n8n / any webhook** — call the portal: `curl -X POST http://host:8787/run?run=1` (an n8n HTTP
  Request node pointed at `/run` turns a schedule or webhook into a regression run). A ready-made
  **nightly** workflow ships at [`workflows/rtm-scheduled-regression.json`](../workflows/rtm-scheduled-regression.json)
  — import it, set the portal URL, and wire a notify node to its `regressions > 0` branch.

Each run can also refresh where humans/agents look: it writes `output.*`, folds the roadmap section,
and (with `?publish=1` / `--publish-confluence`) updates the Confluence page — so Jira/Confluence/local
md all stay current automatically.

## Shared results backend (collector)

For a central server of record **without Jira/Confluence**, run the collector. It receives reports that
projects POST via `output.post`, stores them per project, and serves an aggregated dashboard.

```bash
acp trace collector --port 9000 --token "$RTM_TOKEN"      # the server (one place for all projects)
# each project / CI run posts to it:
acp trace --run --post http://collector:9000/ingest       # or set output.post in the config
```

- `POST /ingest` (token-gated) stores the report under `collector-data/<project>/`.
- `GET /` is the overview — every project with its coverage / verified / failing / commit / last-updated.
- `GET /p/<project>` is that project's full dashboard; `/p/<project>/runs/<snapshot>` are permalinks.
- `--public` opens viewing (ingest still needs the token); `--keep N` caps stored runs per project.

So: **local files** (`output.json`/`runs/`), **git** (committed snapshots + the read-only dashboard),
**or this collector** — pick whichever "where do results live" fits the company.

## Implementation gaps (code-side signal)

Add `code` globs to a scope and tag your implementation with the same `@KEY` convention (e.g. a
`// @PROJ-1` comment by the handler). The report then knows whether each requirement is **referenced in
code** — giving a deterministic implementation gap, no AI:

```bash
acp trace gaps          # 📋 not referenced in code (not started) · 🧪 coded but no test · ❌ tested-not-verified
acp trace gaps --fail-on-gap   # exit 1 if any requirement isn't in code yet
```

The full report's matrix carries `inCode` (true/false/null) and a "🔧 Implementation gaps" section.

## Notifications

Push a message to a webhook (Slack / Teams / any JSON endpoint) so a regression reaches a human:

```bash
acp trace --run --notify https://hooks.slack.com/services/… --notify-on regression
```

Or set it in config (`notify.webhook` + `on`: `regression` | `failing` | `stale` | `always`) — then the
CLI, the portal (`POST /run`), and the scheduled workflow all notify automatically. The payload carries
`text` (what Slack/Teams render, e.g. `RTM @ a1b2c3: ⛔ 1 regression … PROJ-2 verified→failing`) plus
the structured `stats` + `regressions` for generic consumers.

## CI integration (GitHub Actions)

A ready-to-copy workflow lives at [`docs/ci/rtm-github-action.yml`](ci/rtm-github-action.yml). On every
PR it runs the suites, builds the RTM, **fails the check on a regression**, **comments the report on
the PR** (sticky — updated in place), and uploads the HTML dashboard as an artifact. Copy it to
`.github/workflows/rtm.yml`, ensure `acp-trace.json` exists (`acp trace init`), and point the "Get acp"
step at however you install the CLI.

## CI gate

```bash
acp trace --config acp-trace.json --fail-on failing      # exit 1 if any requirement is failing
acp trace --config acp-trace.json --fail-on stale        # exit 1 if anything is failing OR stale (outdated green)
acp trace --config acp-trace.json --fail-on drift        # exit 1 if anything is failing OR drifting
acp trace --config acp-trace.json --run --fail-on regression  # run suites; exit 1 on any regression
```

Run it after your test suites (so the result files exist), commit `docs/RTM.md`, and the diff shows
exactly which requirements changed state at that commit.

## MCP

Agents can call **`requirements_trace`** (`{ configPath?, format?, run? }`) to get the markdown report +
structured stats (incl. regressions) for the current commit, optionally re-running the suites first.
See [CLI_AND_MCP.md](CLI_AND_MCP.md).

## Verifying live Atlassian access

The Jira/Confluence providers are unit-tested against mocks. To confirm they work against your real
instance — **read-only, no content created** — either run the one-command script or the opt-in live
tests:

```bash
# Read-only round-trip (pull the epic/page → markdown, then resolve the write path with --dry-run):
./scripts/verify-atlassian.sh PROJ-12 123456        # epic key, optional page id

# Or the gated integration tests (they SKIP unless these are set):
JIRA_BASE_URL=… JIRA_EMAIL=… JIRA_API_TOKEN=… RTM_LIVE_EPIC=PROJ-12 \
CONFLUENCE_BASE_URL=… CONFLUENCE_EMAIL=… CONFLUENCE_API_TOKEN=… RTM_LIVE_PAGE=123456 \
  npm test
```

`RTM_LIVE_EPIC` / `RTM_LIVE_PAGE` pick the targets; without them the live tests skip so `npm test`
stays green offline.

## How it works (internals)

`src/core/trace/` — `requirements/*` providers → `runner` (optional suite execution) → `testScanner`
(tags + mapping) + `results` (JUnit/TRX) → `computeState` (the join) → `history` (save + regression
diff) → `report/markdown` + `report/html` → `publish` (files / section / Confluence) → `serve` (portal).
`autodetect` powers `trace init`; `gitContext` stamps the commit. Everything except the live
Jira/Confluence fetch is pure and unit-tested offline (`test/trace*.test.js`).
