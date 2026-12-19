import { useEffect, useState } from 'react';
import { shellWindowId } from '../../shared/api';
import { subscribeWorkspace } from '../../shared/workspace-events';
import { startRoomWorker, type RoomRequest } from './local-server-worker';

type Message = { sessionId: string } & (
  | { type: 'start'; entry: string; source: string }
  | { type: 'running'; entry: string; url: string }
  | { type: 'request' } & RoomRequest
  | { type: 'stopped' }
);
type Panel = { entry: string; url?: string; stop: () => void };
type Session = { sessionId: string; worker: ReturnType<typeof startRoomWorker> };

export function useLocalAppServer(id: string) {
  const [panel, setPanel] = useState<Panel>();
  const [error, setError] = useState('');
  useEffect(() => {
    const windowId = shellWindowId();
    let current: Session | undefined;
    let mounted = true;
    async function send(sessionId: string, type: 'ready' | 'failed' | 'stop' | 'response', fields?: object) {
      const response = await fetch('/api/local-server/answer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, windowId, sessionId, type, ...fields }),
        signal: AbortSignal.timeout(5000), keepalive: type === 'stop',
      });
      if (!response.ok || (await response.json()).ok !== true) throw new Error('Local server unavailable.');
    }
    function finish(sessionId: string, reason?: 'failed' | 'stop') {
      if (current?.sessionId !== sessionId) return;
      current.worker.dispose();
      current = undefined;
      if (mounted) {
        setPanel(undefined);
        if (reason === 'failed') setError('Local app server stopped. Check the saved fetch handler.');
      }
      if (reason) void send(sessionId, reason).catch(() => {
        if (mounted && !current) setError('The handler stopped. Jenzi could not confirm listener shutdown.');
      });
    }
    function receive(message: Message) {
      const { sessionId } = message;
      const fail = () => finish(sessionId, 'failed');
      const stop = () => finish(sessionId, 'stop');
      if (message.type === 'start') {
        // Other tabs joining the shared stream replay the same startup
        // snapshot. Keep the original handler and its room state alive.
        if (current?.sessionId === sessionId) return;
        if (current) finish(current.sessionId);
        const worker = startRoomWorker(message.source, () => {
          if (current?.sessionId === sessionId) void send(sessionId, 'ready').catch(fail);
        }, fail);
        current = { sessionId, worker };
        setError('');
        setPanel({ entry: message.entry, stop });
      } else if (current?.sessionId === sessionId) {
        if (message.type === 'running') setPanel({ entry: message.entry, url: message.url, stop });
        else if (message.type === 'stopped') finish(sessionId);
        else if (message.type === 'request') current.worker.request(message, result => {
          if (current?.sessionId === sessionId) {
            void send(sessionId, 'response', { requestId: message.requestId, ...result }).catch(fail);
          }
        });
      }
    }
    const off = subscribeWorkspace({ topic: 'local-server', id, windowId }, value => {
      if (!mounted || !value || typeof value !== 'object' || !('type' in value)) return;
      // Reconnect may happen after the owner lease has already expired.
      if (value.type === 'idle') {
        if (current) finish(current.sessionId);
      } else if ('sessionId' in value && typeof value.sessionId === 'string') receive(value as Message);
    });
    const leave = () => { if (current) finish(current.sessionId, 'stop'); };
    window.addEventListener('pagehide', leave);
    return () => {
      mounted = false;
      window.removeEventListener('pagehide', leave);
      leave();
      off();
    };
  }, [id]);
  return { panel, error };
}
