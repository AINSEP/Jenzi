import { useEffect, useRef, useState } from 'react';
import { createCollectionsApi } from '@jini-ai/admin/screens/collections/api/collections-api';
import { createCollectionEntriesPort } from '@jini-ai/admin/screens/collections/hooks/collection-entries-dependencies.hooks';
import { createCollectionEntryEditorPort } from '@jini-ai/admin/screens/collections/hooks/collection-entry-editor-dependencies.hooks';

export class RecordRequestError extends Error {
  constructor(readonly status: number, readonly code: unknown, message: string) { super(message); }
}

type RecordPorts = {
  list: ReturnType<typeof createCollectionEntriesPort>;
  editor: ReturnType<typeof createCollectionEntryEditorPort>;
  question: string | undefined;
  answer(approved: boolean): void;
};

/** Tovu's Collections client with Jenzi's app prefix and human-only approval handoff. */
export function useRecordPorts(appId: string): RecordPorts {
  const [question, setQuestion] = useState<string>();
  const pending = useRef<((decision: boolean) => void) | undefined>(undefined);
  function answer(approved: boolean) {
    pending.current?.(approved);
    pending.current = undefined;
    setQuestion(undefined);
  }
  useEffect(() => () => { pending.current?.(false); pending.current = undefined; }, []);

  const api = createCollectionsApi({ async request<T>({ path }: { path: string }, options?: { init?: RequestInit }) {
    const send = async (init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if (init?.body !== undefined) headers.set('Content-Type', 'application/json');
      return fetch(`/api/app-backend/${encodeURIComponent(appId)}/admin${path}`,
        { ...init, headers, credentials: 'same-origin', cache: 'no-store' });
    };
    let response = await send(options?.init);
    let json = await response.json();
    if (response.status === 409 && json?.code === 'APPROVAL_REQUIRED' && typeof json.token === 'string' &&
        typeof json.error === 'string' && typeof options?.init?.body === 'string') {
      const approval = json;
      const approved = await new Promise<boolean>(resolve => { pending.current = resolve; setQuestion(approval.error); });
      if (!approved) throw new RecordRequestError(409, 'APPROVAL_DENIED', 'Change cancelled.');
      const body = { ...JSON.parse(options.init.body), confirmationToken: approval.token };
      response = await send({ ...options.init, body: JSON.stringify(body) });
      json = await response.json();
    }
    if (!response.ok) throw new RecordRequestError(response.status, json?.code,
      typeof json?.error === 'string' ? json.error : 'Could not finish the record request.');
    return json as T;
  } });
  return { list: createCollectionEntriesPort({ api }), editor: createCollectionEntryEditorPort({ api }), question, answer };
}
