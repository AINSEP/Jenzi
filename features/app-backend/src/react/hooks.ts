import { useEffect, useState, type FormEvent } from 'react';
import { formatUserFacingError } from '@jini-ai/core';
import type { AdminUser } from '@jini-ai/core/contracts/site/user-management-react';
import { useLogin } from '@jini-ai/user-management/react';

type OwnerView = 'loading' | 'setup' | 'login' | 'owner' | 'unavailable';

export type AdminRequest = (path: string, init: RequestInit) => Promise<Response>;

/** Owner credentials use the private Admin transport, never the assistant tool bridge. */
async function send<T>(request: AdminRequest, part: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await request('/' + part, {
    method: body === undefined ? 'GET' : 'POST', signal,
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (response.status === 401) throw new OwnerSignInRequired();
  if (!response.ok) {
    const refusal = await response.json().catch(() => null);
    throw new AdminRequestError(typeof refusal?.error === 'string' ? refusal.error : 'App Admin could not finish the request.',
      response.status, typeof refusal?.code === 'string' ? refusal.code : undefined,
      typeof refusal?.errorId === 'string' ? refusal.errorId : undefined);
  }
  return response.json() as Promise<T>;
}

class AdminRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly errorId?: string) { super(message); }
}

class OwnerSignInRequired extends Error {
  constructor() { super('Invalid username or password.'); }
}

/** Bind the same Jini password controller Tovu hands to Login, minus MFA and recovery slots. */
export function useOwnerLogin(request: AdminRequest, onLogin: (user: AdminUser) => void) {
  const controller = useLogin({ onLogin, port: { login: body => send<{ user: AdminUser }>(request, 'login', body) },
    translate: String }, { initialUsername: 'owner' });
  return { ...controller, failure: controller.error ? formatUserFacingError({
    message: controller.error, action: 'Check the credentials and try again.', step: 'app-owner-sign-in', cause: null,
  }) : null };
}

export function useOwnerAdmin(id: string, request: AdminRequest) {
  const [view, setView] = useState<OwnerView>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const me = (signal?: AbortSignal) => send<{ user: AdminUser }>(request, 'me', undefined, signal);
  useEffect(() => {
    const abort = new AbortController();
    const update = (next: OwnerView) => { if (!abort.signal.aborted) setView(next); };
    void send<{ configured: boolean }>(request, 'status', undefined, abort.signal).then(async ({ configured }) => {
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
    try { await send(request, 'setup', { password }); setView('login'); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await send(request, 'logout', {}); setView('login'); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return { view, busy, error, setup, signOut, me,
    signedIn: () => { void me().then(() => setView('owner'), () => setView('unavailable')); } };
}

export function useMembers(request: AdminRequest) {
  const [emails, setEmails] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    void send<{ emails: string[] }>(request, 'members', undefined, abort.signal).then(result => {
      if (!abort.signal.aborted) setEmails(result.emails);
    }).catch(() => { if (!abort.signal.aborted) setError('Could not load members.'); })
      .finally(() => { if (!abort.signal.aborted) setBusy(false); });
    return () => abort.abort();
  }, []);
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const result = await send<{ emails: string[] }>(request, 'members', { email: fields.get('email'), password: fields.get('password') });
      setEmails(result.emails);
      setOpen(false);
    } catch (failure) {
      setError(failure instanceof AdminRequestError ? failure.message : 'Could not add this member.');
    } finally { setBusy(false); }
  }
  return { emails, open, busy, error, add, show: () => { setError(''); setOpen(true); }, close: () => { setError(''); setOpen(false); } };
}
