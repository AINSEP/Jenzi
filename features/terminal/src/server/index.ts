import { createToolRegistry } from '@jini-ai/core';
import { createTerminalSessionManager, createTerminalToolRegistrations, createToolExecutor, resolveRunEnv } from '@jini-ai/daemon';
import { createTerminalService } from '@jini-ai/platform';

type SpawnLoader = NonNullable<Parameters<typeof createTerminalService>[0]['loadSpawnPty']>;

export function createWorkspaceTerminal({ loadSpawnPty, canCreate }: {
  loadSpawnPty: SpawnLoader; canCreate: (principalId: string, input: unknown) => boolean;
}) {
  const terminalService = createTerminalService({
    async loadSpawnPty() {
      const spawn = await loadSpawnPty();
      return (shell, args, options) => {
        // Platform 0.7.12 supplies process.env here. Use the daemon's credential-free baseline
        // before starting any interactive shell, including one opened through an approval card.
        const env = resolveRunEnv({ input: {}, hostEnv: options.env });
        const pty = spawn(shell, args, { ...options, env });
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
