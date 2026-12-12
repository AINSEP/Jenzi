// The pure Board route parser. It never touches a platform API, so both faces and the host tests use it.
// Raw input is split at its delimiters first; each segment or key/value is percent-decoded exactly once.

import type { BoardIntent } from './ports.ts';

export type BoardRoute = BoardIntent;

export type RouteErrorCode =
  | 'invalid-input' | 'too-long' | 'control-character' | 'backslash'
  | 'bad-scheme' | 'bad-authority' | 'credentials' | 'protocol-relative'
  | 'bad-encoding' | 'encoded-separator' | 'traversal' | 'empty-segment'
  | 'out-of-scope' | 'duplicate-parameter' | 'unknown-parameter' | 'bad-parameter' | 'unknown-route';

export type RouteParseResult =
  | { ok: true; route: BoardRoute; returnTo: BoardRoute | null }
  | { ok: false; error: RouteErrorCode };

export type RouteConfig = {
  /** The app scheme, such as jenzi. Compared case-insensitively. */
  scheme: string;
  /** The app authority, such as fieldnotes. Compared case-insensitively. */
  authority: string;
  /** Where the app lives. Route paths must stay inside it. */
  basePath: string;
  /** The one Expo Go development origin that may use its /--/ prefix, such as exp://127.0.0.1:8081. */
  expoGoOrigin?: string;
  /** Longest accepted raw reference. */
  maxLength?: number;
};

const defaultMaxLength = 2048;
const maxItemIdLength = 128;
const itemIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const schemePattern = /^([A-Za-z][A-Za-z0-9+.-]*):/;

/** C0 controls and DEL, checked by code point so the source needs no control-character regex. */
function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

type UriParts = { scheme: string | null; authority: string | null; path: string; query: string; fragment: string | null };

function fail(error: RouteErrorCode): RouteParseResult {
  return { ok: false, error };
}

/** Decode one raw component. A malformed escape is a typed failure, never an exception. */
function decodeOnce(raw: string): string | null {
  try { return decodeURIComponent(raw); } catch { return null; }
}

/** Split the raw URI at its delimiters without decoding anything yet. */
function splitUri(raw: string): UriParts {
  const hash = raw.indexOf('#');
  const beforeFragment = hash === -1 ? raw : raw.slice(0, hash);
  const fragment = hash === -1 ? null : raw.slice(hash + 1);
  const question = beforeFragment.indexOf('?');
  const beforeQuery = question === -1 ? beforeFragment : beforeFragment.slice(0, question);
  const query = question === -1 ? '' : beforeFragment.slice(question + 1);
  const scheme = schemePattern.exec(beforeQuery);
  if (!scheme) return { scheme: null, authority: null, path: beforeQuery, query, fragment };
  let rest = beforeQuery.slice(scheme[0].length);
  let authority: string | null = null;
  if (rest.startsWith('//')) {
    rest = rest.slice(2);
    const end = rest.search(/[/?#]/);
    authority = end === -1 ? rest : rest.slice(0, end);
    rest = end === -1 ? '' : rest.slice(end);
  }
  return { scheme: scheme[1]!.toLowerCase(), authority, path: rest, query, fragment };
}

/** Split raw path segments at "/" and decode each one once. */
function pathSegments(rawPath: string): string[] | RouteErrorCode {
  const segments: string[] = [];
  const raw = rawPath.split('/');
  for (const [index, part] of raw.entries()) {
    if (!part) {
      if (index === 0 || index === raw.length - 1) continue;
      return 'empty-segment';
    }
    const value = decodeOnce(part);
    if (value === null) return 'bad-encoding';
    if (hasControl(value)) return 'control-character';
    if (value === '.' || value === '..') return 'traversal';
    if (/[/\\?#]/.test(value)) return 'encoded-separator';
    segments.push(value);
  }
  return segments;
}

/** Split raw query pairs at "&" and "=", then decode each key and value once. */
function queryPairs(rawQuery: string): Map<string, string> | RouteErrorCode {
  const pairs = new Map<string, string>();
  if (!rawQuery) return pairs;
  for (const part of rawQuery.split('&')) {
    if (!part) return 'bad-parameter';
    const equals = part.indexOf('=');
    const key = decodeOnce(equals === -1 ? part : part.slice(0, equals));
    const value = decodeOnce(equals === -1 ? '' : part.slice(equals + 1));
    if (key === null || value === null) return 'bad-encoding';
    if (!key || hasControl(key) || hasControl(value)) return 'control-character';
    if (pairs.has(key)) return 'duplicate-parameter';
    pairs.set(key, value);
  }
  return pairs;
}

function withinBase(segments: readonly string[], base: readonly string[]): boolean {
  return base.every((segment, index) => segments[index] === segment);
}

/** Match decoded app-relative segments against the Board intent table. */
function matchRoute(segments: readonly string[]): BoardRoute | null {
  if (segments.length === 1 && segments[0] === 'board') return { screen: 'board' };
  if (segments.length === 3 && segments[0] === 'board' && segments[1] === 'item') {
    const itemId = segments[2]!;
    if (!itemId || itemId.length > maxItemIdLength || !itemIdPattern.test(itemId)) return null;
    return { screen: 'boardItem', itemId };
  }
  return null;
}

/** The canonical path for an intent. Faces put it in a hash, a deep link or a history entry. */
export function formatBoardRoute(intent: BoardRoute): string {
  return intent.screen === 'board' ? '/board' : '/board/item/' + encodeURIComponent(intent.itemId);
}

/** Parse a return target as an internal route. It is already decoded once, so it may not encode again. */
function parseReturnTo(value: string, base: readonly string[]): BoardRoute | RouteErrorCode {
  if (!value.startsWith('/') || value.startsWith('//')) return 'out-of-scope';
  if (/[\\?#%]/.test(value) || hasControl(value)) return 'out-of-scope';
  const segments = value.split('/').filter((segment, index, all) => !(segment === '' && (index === 0 || index === all.length - 1)));
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) return 'out-of-scope';
  if (!withinBase(segments, base)) return 'out-of-scope';
  return matchRoute(segments.slice(base.length)) ?? 'unknown-route';
}

/** Parse one Board reference. Returns a typed result; never throws. */
export function parseBoardRoute({ href, config }: { href: string; config: RouteConfig }): RouteParseResult {
  const maxLength = config.maxLength ?? defaultMaxLength;
  if (typeof href !== 'string' || !href) return fail('invalid-input');
  if (href.length > maxLength) return fail('too-long');
  if (hasControl(href)) return fail('control-character');
  if (href.includes('\\')) return fail('backslash');
  if (href.startsWith('//')) return fail('protocol-relative');

  const parts = splitUri(href);
  const base = pathSegments(config.basePath);
  if (typeof base === 'string') return fail('out-of-scope');

  let path = parts.path || '/';
  let expoGo = false;
  if (parts.scheme !== null) {
    const origin = parts.scheme + '://' + (parts.authority ?? '');
    const expoGoOrigin = config.expoGoOrigin?.toLowerCase();
    expoGo = Boolean(expoGoOrigin && parts.scheme === 'exp' && origin.toLowerCase() === expoGoOrigin);
    if (expoGo) {
      if (!path.startsWith('/--/')) return fail('out-of-scope');
      path = '/' + path.slice('/--/'.length);
    } else {
      if (parts.scheme !== config.scheme.toLowerCase()) return fail('bad-scheme');
      if (parts.authority === null) return fail('bad-authority');
      if (parts.authority.includes('@')) return fail('credentials');
      if (parts.authority.toLowerCase() !== config.authority.toLowerCase()) return fail('bad-authority');
    }
  } else if (parts.authority !== null) {
    return fail('protocol-relative');
  } else if (!path.startsWith('/')) {
    return fail('out-of-scope');
  }

  const documentSegments = pathSegments(path);
  if (typeof documentSegments === 'string') return fail(documentSegments);
  if (!withinBase(documentSegments, base)) return fail('out-of-scope');

  let routePath = path;
  let routeQuery = parts.query;
  if (parts.fragment !== null && parts.fragment !== '') {
    if (!parts.fragment.startsWith('/')) return fail('out-of-scope');
    const question = parts.fragment.indexOf('?');
    routePath = question === -1 ? parts.fragment : parts.fragment.slice(0, question);
    routeQuery = question === -1 ? '' : parts.fragment.slice(question + 1);
  }

  const routeSegments = pathSegments(routePath);
  if (typeof routeSegments === 'string') return fail(routeSegments);
  const appBase = parts.fragment ? [] : base;
  const route = matchRoute(routeSegments.slice(appBase.length));
  if (!route) return fail('unknown-route');

  const query = queryPairs(routeQuery);
  if (typeof query === 'string') return fail(query);
  let returnTo: BoardRoute | null = null;
  for (const [key, value] of query) {
    if (key !== 'returnTo') return fail('unknown-parameter');
    const target = parseReturnTo(value, appBase);
    if (typeof target === 'string') return fail(target);
    returnTo = target;
  }
  return { ok: true, route, returnTo };
}
