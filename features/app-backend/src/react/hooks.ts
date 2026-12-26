import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatIncidentCopy, isIncidentId } from '@jini-ai/core/errors/reporter';
import { formatUserFacingError } from '@jini-ai/core';
import type { AdminUser } from '@jini-ai/core/contracts/site/user-management-react';
import { useLogin } from '@jini-ai/user-management/react';
import type { AppBackendStatus } from '../index';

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
    const failure = adminFailure(await response.json().catch(() => null), 'App Admin could not finish the request.');
    throw new AdminRequestError(failure.message, response.status, failure.code, failure.errorId);
  }
  return response.json() as Promise<T>;
}

// Owner routes return flat refusals. The Jini route dispatcher nests its safe message and requestId.
export function adminFailure(body: unknown, fallback: string) {
  const envelope = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const detail = envelope.error && typeof envelope.error === 'object' ? envelope.error as Record<string, unknown> : envelope;
  const message = typeof envelope.error === 'string' ? envelope.error : detail.message;
  const copy = typeof message === 'string' && message.trim() ? message : fallback;
  const reference = isIncidentId(detail.errorId) ? detail.errorId : detail.requestId;
  const errorId = isIncidentId(reference) ? reference : undefined;
  return { message: errorId && !copy.includes(errorId) ? formatIncidentCopy({ message: copy, reference: errorId }) : copy,
    code: typeof detail.code === 'string' ? detail.code : undefined, errorId };
}

class AdminRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly errorId?: string) { super(message); }
}

const failureCopy = (error: unknown, fallback: string) => error instanceof AdminRequestError ? error.message : fallback;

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
  const [statusAttempt, setStatusAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const me = (signal?: AbortSignal) => send<{ user: AdminUser }>(request, 'me', undefined, signal);
  useEffect(() => {
    const abort = new AbortController();
    const update = (next: OwnerView) => { if (!abort.signal.aborted) setView(next); };
    const unavailable = (error: unknown) => {
      if (abort.signal.aborted) return;
      setError(failureCopy(error, 'App Admin is unavailable. Start the local data store first.'));
      setView('unavailable');
    };
    void send<{ configured: boolean }>(request, 'status', undefined, abort.signal).then(async ({ configured }) => {
      if (!configured) { update('setup'); return; }
      try { await me(abort.signal); update('owner'); }
      catch (error) { if (error instanceof OwnerSignInRequired) update('login'); else unavailable(error); }
    }, unavailable);
    return () => abort.abort();
  }, [id, statusAttempt]);

  async function setup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const password = new FormData(form).get('password');
    form.reset();
    setBusy(true);
    setError('');
    try { await send(request, 'setup', { password }); setView('login'); }
    catch (error) { setError(failureCopy(error, 'App Admin could not finish the request.')); }
    finally { setBusy(false); }
  }
  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await send(request, 'logout', {}); setView('login'); }
    catch (error) { setError(failureCopy(error, 'App Admin could not finish the request.')); }
    finally { setBusy(false); }
  }
  function retry() {
    setError('');
    setView('loading');
    setStatusAttempt(value => value + 1);
  }
  return { view, busy, error, setup, signOut, me, retry,
    signedIn: () => { void me().then(() => setView('owner'), error => {
      setError(failureCopy(error, 'App Admin is unavailable. Try signing in again.'));
      setView('unavailable');
    }); } };
}

export function useMembers(request: AdminRequest) {
  const [emails, setEmails] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const [listAttempt, setListAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void send<{ emails: string[] }>(request, 'members', undefined, abort.signal).then(result => {
      if (abort.signal.aborted) return;
      setEmails(result.emails);
      setReadError('');
    }).catch(error => { if (!abort.signal.aborted) setReadError(failureCopy(error, 'Could not load members.')); })
      .finally(() => { if (!abort.signal.aborted) setBusy(false); });
    return () => abort.abort();
  }, [listAttempt]);
  function retry() {
    if (busy) return;
    setBusy(true);
    setListAttempt(value => value + 1);
  }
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
  return { emails, open, busy, error, readError, retry, add, show: () => { setError(''); setOpen(true); }, close: () => { setError(''); setOpen(false); } };
}

export type BackendControls = {
  status: (signal?: AbortSignal) => Promise<AppBackendStatus>;
  open: (signal?: AbortSignal) => Promise<string>;
  enable: () => Promise<unknown>;
  stop: () => Promise<unknown>;
};

const backendFailures = {
  status: { message: 'Could not refresh local data status.', step: 'BACKEND_STATUS_FAILED' },
  link: { message: 'Could not get the local Admin link.', step: 'BACKEND_ADMIN_LINK_FAILED' },
  ready: { message: 'Could not stop local data.', step: 'BACKEND_STOP_FAILED' },
  stopped: { message: 'Could not start local data.', step: 'BACKEND_START_FAILED' },
  disabled: { message: 'Could not enable local data.', step: 'BACKEND_ENABLE_FAILED' },
} as const;

/** Keep the app's backend actions tied to the last confirmed status. */
export function useBackendStatus({ appId, section, controls }: {
  appId: string; section: string; controls: BackendControls;
}) {
  const [status, setStatus] = useState<AppBackendStatus>();
  const [href, setHref] = useState<string>();
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<ReturnType<typeof formatUserFacingError>>();
  const scope = useRef<AbortSignal>(null);

  async function update(signal: AbortSignal, change?: AppBackendStatus['state']) {
    setBusy(true);
    setFailure(undefined);
    setHref(undefined);
    let operation: keyof typeof backendFailures = change ?? 'status';
    try {
      if (change) {
        setStatus(undefined);
        await (change === 'ready' ? controls.stop() : controls.enable());
      }
      if (signal.aborted) return;
      operation = 'status';
      const next = await controls.status(signal);
      if (signal.aborted) return;
      setStatus(next);
      if (next.state === 'ready') {
        operation = 'link';
        const target = await controls.open(signal);
        if (!signal.aborted) setHref(target);
      }
    } catch (cause) {
      if (signal.aborted) return;
      if (operation === 'status') setStatus(undefined);
      setFailure(formatUserFacingError({
        ...backendFailures[operation], action: 'Retry to check local data again.', cause,
      }));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const abort = new AbortController();
    scope.current = abort.signal;
    void update(abort.signal);
    return () => abort.abort();
  }, [appId, section]);

  return {
    status, href, busy, failure,
    retry: () => {
      if (!busy && scope.current && !scope.current.aborted) void update(scope.current);
    },
    change: () => {
      if (!busy && status && scope.current && !scope.current.aborted) void update(scope.current, status.state);
    },
  };
}
