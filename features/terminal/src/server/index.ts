import { createToolRegistry } from '@jini-ai/core';
import { createTerminalSessionManager, createTerminalToolRegistrations, createToolExecutor } from '@jini-ai/daemon';
import { createTerminalService } from '@jini-ai/platform';

type SpawnLoader = NonNullable<Parameters<typeof createTerminalService>[0]['loadSpawnPty']>;

export function createWorkspaceTerminal({ loadSpawnPty, canCreate }: {
  loadSpawnPty: SpawnLoader; canCreate: (principalId: string, input: unknown) => boolean;
}) {
  const terminalService = createTerminalService({
    async loadSpawnPty() {
      const spawn = await loadSpawnPty();
      return (...args) => {
        const pty = spawn(...args);
        // Interactive POSIX shells can ignore SIGTERM. Hang up the owned PTY on Close or shutdown.
        return { ...pty, kill: signal => pty.kill(process.platform !== 'win32' && signal === 'SIGTERM' ? 'SIGHUP' : signal) };
      };
    },
    maxBufferBytes: 64_000,
  });
  const manager = createTerminalSessionManager({ terminalService });
  const registry = createToolRegistry({});
  registry.register(createTerminalToolRegistrations({ manager }, {
    policy: { authorize: ({ principal, input }) => canCreate(principal.id, input) ? 'allow' : 'deny' },
  }).create);
  return { manager, toolExecutor: createToolExecutor({ registry }), close: () => manager.shutdownActive() };
}
