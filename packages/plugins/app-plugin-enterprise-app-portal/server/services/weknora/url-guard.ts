import { isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';

import { portalError } from '../../errors.js';
import {
  hostAllowed,
  isBlockedIp,
  type DnsLookup,
  type ResolvedAddress,
} from '../url-guard.js';

/**
 * Ports that are never a WeKnora management API. Host allowlisting still
 * decides which names may be called; this only stops the guard from targeting
 * SSH, mail, directory, and datastore ports.
 */
const DENIED_PORTS = new Set([
  22, 23, 25, 53, 110, 143, 445, 3389, 3306, 5432, 6379, 9200, 11211, 27017,
]);

export interface WeKnoraUrlGuardOptions {
  readonly allowHttp?: boolean;
  readonly allowPrivateDns?: boolean;
  readonly allowedPorts?: readonly number[];
  readonly lookup?: DnsLookup;
}

function reject(message: string, permission = false): never {
  throw portalError(
    permission ? 'PERMISSION_DENIED' : 'INVALID_ARGUMENT',
    'WEKNORA_API_URL_NOT_ALLOWED',
    message,
  );
}

function effectivePort(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === 'http:' ? 80 : 443;
}

/**
 * Validates a server-side WeKnora management origin.
 * Independent of the Octop management URL guard and the employee launch guard.
 * The returned URL has no userinfo, query, or fragment.
 */
export async function assertWeKnoraApiBaseUrl(
  raw: string,
  allowlist: readonly string[],
  options: WeKnoraUrlGuardOptions = {},
): Promise<URL> {
  const allowHttp = options.allowHttp === true;
  const allowPrivateDns = options.allowPrivateDns === true;
  const lookup =
    options.lookup ?? ((hostname) => dnsLookup(hostname, { all: true }));
  const parsed = parseWeKnoraManagementUrl(raw);
  const protocolOk =
    parsed.protocol === 'https:' || (allowHttp && parsed.protocol === 'http:');
  if (!protocolOk) {
    reject(
      allowHttp
        ? 'Only HTTP or HTTPS WeKnora API URLs are accepted.'
        : 'Only HTTPS WeKnora API URLs are accepted. HTTP requires weknora.apiAllowHttp.',
    );
  }
  if (parsed.username || parsed.password || parsed.hash) {
    reject('WeKnora API URLs must not include userinfo or a fragment.');
  }
  if (parsed.search) {
    reject('WeKnora API URLs must not include a query string.');
  }
  if (!parsed.hostname) {
    reject('WeKnora API URLs must include a host.');
  }
  if (!hostAllowed(parsed.hostname, allowlist)) {
    reject('The WeKnora API host is not on the deployment allowlist.', true);
  }
  const port = effectivePort(parsed);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    reject('The WeKnora API port is not allowed.');
  }
  if (DENIED_PORTS.has(port)) {
    reject(`Port ${port} is not allowed for the WeKnora management API.`);
  }
  if (
    options.allowedPorts &&
    !options.allowedPorts.some((entry) => entry === port)
  ) {
    reject(`Port ${port} is not on the WeKnora API port allowlist.`);
  }
  await assertAddresses(parsed.hostname, lookup, allowPrivateDns);
  parsed.search = '';
  parsed.hash = '';
  parsed.username = '';
  parsed.password = '';
  return parsed;
}

async function assertAddresses(
  hostname: string,
  lookup: DnsLookup,
  allowPrivateDns: boolean,
): Promise<void> {
  if (isIP(hostname)) {
    if (!allowPrivateDns && isBlockedIp(hostname)) {
      reject(
        'The WeKnora API host is a private, link-local, or metadata address.',
        true,
      );
    }
    return;
  }
  let addresses: readonly ResolvedAddress[];
  try {
    addresses = await lookup(hostname);
  } catch {
    throw portalError(
      'FAILED_PRECONDITION',
      'WEKNORA_API_URL_NOT_ALLOWED',
      'The WeKnora API host could not be resolved.',
    );
  }
  if (addresses.length === 0) {
    reject('The WeKnora API host did not resolve to an address.', true);
  }
  if (
    !allowPrivateDns &&
    addresses.some((entry) => isBlockedIp(entry.address))
  ) {
    reject(
      'The WeKnora API host resolves to a private, link-local, or metadata address.',
      true,
    );
  }
}

/**
 * Origin plus effective mount prefix, without a trailing slash, query, or
 * fragment. A single trailing `/api/v1` is stripped so the HTTP client can
 * append `/api/v1` once. `/team-a` and `/team-b` stay distinct.
 */
export function formatWeKnoraApiBaseUrl(url: URL): string {
  const origin = originString(url);
  const mount = mountPrefix(url.pathname);
  return mount === '/' ? origin : `${origin}${mount}`;
}

export function weknoraDeploymentIdentityKey(url: URL): string {
  return formatWeKnoraApiBaseUrl(url);
}

export function parseWeKnoraManagementUrl(raw: string): URL {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    trimmed.includes('#') ||
    trimmed.includes('@') ||
    /%2f|%5c/iu.test(trimmed) ||
    trimmed.toLowerCase().startsWith('javascript:') ||
    trimmed.toLowerCase().startsWith('data:')
  ) {
    reject(
      'WeKnora API URLs must be absolute http(s) origins without userinfo, fragments, or encoded separators.',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    reject('The WeKnora API URL is not a valid absolute URL.');
  }
  if (parsed.username || parsed.password || parsed.hash) {
    reject('WeKnora API URLs must not include userinfo or a fragment.');
  }
  if (parsed.search) {
    reject('WeKnora API URLs must not include a query string.');
  }
  if (!parsed.hostname) {
    reject('WeKnora API URLs must include a host.');
  }
  if (parsed.pathname.split('/').includes('..')) {
    reject('WeKnora API URLs must not include parent-path segments.');
  }
  return parsed;
}

function originString(url: URL): string {
  const host = url.hostname.toLowerCase().replace(/\.$/u, '');
  const port = url.port;
  const defaultPort =
    url.protocol === 'https:' ? '443' : url.protocol === 'http:' ? '80' : '';
  if (!port || port === defaultPort) return `${url.protocol}//${host}`;
  return `${url.protocol}//${host}:${port}`;
}

function mountPrefix(pathname: string): string {
  const collapsed = pathname.replace(/\/{2,}/gu, '/');
  let path = collapsed.replace(/\/+$/u, '') || '/';
  if (path.endsWith('/api/v1')) {
    path = path.slice(0, -'/api/v1'.length) || '/';
  } else if (path === '/api') {
    path = '/';
  }
  return path;
}
