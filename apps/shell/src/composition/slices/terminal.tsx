import { WorkspaceTerminal as Panel, publishTerminalAction, type TerminalAction, type TerminalPort } from '@jenzi/terminal/react';
import { subscribeWorkspace } from '../../shared/workspace-events';

const endpoint = '/api/terminals';
const pathFor = (id: string) => '/' + encodeURIComponent(id);

async function terminalRequest<T>({ path, method }: { path: string; method: 'POST' | 'DELETE' }, { value }: { value?: object } = {}): Promise<T> {
  const response = await fetch(endpoint + path, {
    method, keepalive: method === 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  // A broken answer is reported like any other failure, not as a JSON parsing error.
  const result = await response.json().catch(() => undefined);
  if (!response.ok || result === undefined) throw new Error(result?.error?.message ?? 'The terminal request failed.');
  return result;
}

const port: TerminalPort = {
  open: appId => terminalRequest({ path: '', method: 'POST' }, { value: { resourceRef: appId } }),
  close: id => terminalRequest({ path: pathFor(id), method: 'DELETE' }),
  write: (id, data) => terminalRequest({ path: pathFor(id) + '/stdin', method: 'POST' }, { value: { data } }),
  connect(id) {
    let close: (() => void) | undefined;
    return { close: () => close?.(), listen(onData, onExit) {
      close = subscribeWorkspace({ topic: 'terminal', id }, value => {
        const { event, data } = value as { event: string; data: { data: string } };
        if (event === 'data') onData(data.data);
        else if (event === 'exit') onExit();
      });
    } };
  },
};

export const WorkspaceTerminal = ({ appId }: { appId: string }) => <Panel appId={appId} port={port} />;
export const onTerminalAction = ({ appId, action }: { appId: string; action: TerminalAction }) => publishTerminalAction({ appId, action });
