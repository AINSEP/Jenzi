import type { ToolDescriptor } from '@jini-ai/core';
import { EMPTY_COMMAND_INPUT_SCHEMA } from '@jini-ai/core/tool-command-validation';
import { createCommandSurface, defineCommand, type CommandSurfaceHost } from '@jini-ai/mcp/zod';

/** One hosted projection of the admitted run view, with no command-specific wiring. */
export function bindCommands<Caller>(descriptors: readonly ToolDescriptor[], host: Pick<CommandSurfaceHost<Caller>, 'admit' | 'dispatch'>) {
  return createCommandSurface<Caller>({
    ...host,
    commands: descriptors.filter(({ metadata }) => metadata?.callerScope !== 'host-only' && metadata?.callerScope !== 'authenticated-frontend')
      .map(descriptor => defineCommand({
        ...descriptor, description: descriptor.description ?? descriptor.id,
        input: descriptor.inputSchema ?? EMPTY_COMMAND_INPUT_SCHEMA, example: descriptor.inputExample,
        keywords: descriptor.metadata?.search?.keywords?.split(/\s+/),
        usageNotes: descriptor.usageNotes ?? (descriptor.inputExample
          ? 'Examples are illustrative. Use IDs and values from your current Jenzi view.' : undefined),
      })),
  });
}
