import type { HttpClient } from '../../core/ports.ts';

/** The web face's fetch-like client for core. */
export const http: HttpClient = (url, { timeoutMs, ...init }) => fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
