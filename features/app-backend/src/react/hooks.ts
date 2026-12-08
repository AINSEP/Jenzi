import { useEffect, useState, type FormEvent } from 'react';
import { formatUserFacingError } from '@jini-ai/core';
import type { AdminUser } from '@jini-ai/core/contracts/site/user-management-react';
import { useLogin } from '@jini-ai/user-management/react';

type OwnerView = 'loading' | 'setup' | 'login' | 'owner' | 'unavailable';

/** Same-origin staff transport. No credentials go through the assistant/tool dispatcher. */
async function request<T>(id: string, part: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/app-backend/${encodeURIComponent(id)}/admin/${part}`, {
    method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store', signal,
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (response.status === 401) throw new OwnerSignInRequired();
  if (!response.ok) {
    const refusal = await response.json().catch(() => null);
    throw new Error(response.status === 400 && typeof refusal?.error === 'string' ? refusal.error : 'App Admin could not finish the request.');
  }
  return response.json() as Promise<T>;
}

class OwnerSignInRequired extends Error {
  constructor() { super('Invalid username or password.'); }
}

/** Bind the same Jini password controller Tovu hands to Login, minus MFA and recovery slots. */
export function useOwnerLogin(id: string, onLogin: (user: AdminUser) => void) {
  const controller = useLogin({ onLogin, port: { login: body => request<{ user: AdminUser }>(id, 'login', body) },
    translate: String }, { initialUsername: 'owner' });
  return { ...controller, failure: controller.error ? formatUserFacingError({
    message: controller.error, action: 'Check the credentials and try again.', step: 'app-owner-sign-in', cause: null,
  }) : null };
}

export function useOwnerAdmin(id: string) {
  const [view, setView] = useState<OwnerView>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const me = (signal?: AbortSignal) => request<{ user: AdminUser }>(id, 'me', undefined, signal);
  useEffect(() => {
    const abort = new AbortController();
    const update = (next: OwnerView) => { if (!abort.signal.aborted) setView(next); };
    void request<{ configured: boolean }>(id, 'status', undefined, abort.signal).then(async ({ configured }) => {
      if (!configured) { update('setup'); return; }
      try { await me(abort.signal); update('owner'); }
      catch (error) { update(error instanceof OwnerSignInRequired ? 'login' : 'unavailable'); }
    }, () => update('unavailable'));
    return () => abort.abort();
  }, [id]);

  async function setup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const password = new FormData(form).get('password');
    form.reset();
    setBusy(true);
    setError('');
    try { await request(id, 'setup', { password }); setView('login'); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await request(id, 'logout', {}); setView('login'); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return { view, busy, error, setup, signOut, me,
    signedIn: () => { void me().then(() => setView('owner'), () => setView('unavailable')); } };
}
