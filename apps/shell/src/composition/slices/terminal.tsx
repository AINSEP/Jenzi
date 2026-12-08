import { WorkspaceTerminal as Panel, publishTerminalAction, type TerminalAction, type TerminalPort } from '@jenzi/terminal/react';

const endpoint = '/api/terminals';
const pathFor = (id: string) => '/' + encodeURIComponent(id);

async function terminalRequest<T>({ path, method }: { path: string; method: 'POST' | 'DELETE' }, { value }: { value?: object } = {}): Promise<T> {
  const response = await fetch(endpoint + path, {
    method, keepalive: method === 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message ?? 'The terminal request failed.');
  return result;
}

const port: TerminalPort = {
  open: appId => terminalRequest({ path: '', method: 'POST' }, { value: { resourceRef: appId } }),
  close: id => terminalRequest({ path: pathFor(id), method: 'DELETE' }),
  write: (id, data) => terminalRequest({ path: pathFor(id) + '/stdin', method: 'POST' }, { value: { data } }),
  connect(id) {
    const stream = new EventSource(endpoint + pathFor(id) + '/stream');
    return { close: () => stream.close(), listen(onData, onExit) {
      stream.addEventListener('data', (event: MessageEvent<string>) => {
        const { data } = JSON.parse(event.data) as { data: { data: string } };
        onData(data.data);
      });
      stream.addEventListener('exit', onExit);
    } };
  },
};

export const WorkspaceTerminal = ({ appId }: { appId: string }) => <Panel appId={appId} port={port} />;
export const onTerminalAction = ({ appId, action }: { appId: string; action: TerminalAction }) => publishTerminalAction({ appId, action });
