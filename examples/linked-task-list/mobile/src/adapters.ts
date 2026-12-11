import type { HttpClient } from '../../core/ports.ts';

/** The phone face's fetch-like client for core. */
export const http: HttpClient = async (url, { timeoutMs, ...init }) => {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetch(url, { ...init, signal: controller.signal }); }
  finally { clearTimeout(deadline); }
};
