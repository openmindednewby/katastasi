/**
 * Browser-side attacks on a local server: any page the user opens can send requests to 127.0.0.1.
 * `isCrossSite` stops another site's page (CSRF); `isTrustedHost` stops a public name that is
 * re-pointed at this machine (DNS rebinding), where the browser believes the request is same-origin.
 */
import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';

/** True when a browser says another origin sent this request. Non-browser callers send neither header. */
export function isCrossSite(headers: IncomingHttpHeaders): boolean {
  const site = headers['sec-fetch-site'];
  if (site !== undefined) return site !== 'same-origin' && site !== 'none';
  if (headers.origin === undefined) return false;
  try {
    return new URL(headers.origin).host !== headers.host?.toLowerCase();
  } catch {
    return true;
  }
}

/** True for names that public DNS cannot re-point: an IP, a single-label name, `*.internal`, or the bind host. */
export function isTrustedHost(headers: IncomingHttpHeaders, bindHost: string): boolean {
  if (headers.host === undefined) return true;
  const name = hostName(headers.host);
  if (name === null) return false;
  return isIP(name) !== 0 || !name.includes('.') || name.endsWith('.internal') || name === bindHost.toLowerCase();
}

function hostName(host: string): string | null {
  try {
    return new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return null;
  }
}
