import type { ToolDescriptor } from '@jini-ai/core';
import { EMPTY_COMMAND_INPUT_SCHEMA } from '@jini-ai/core/tool-command-validation';
import { createCommandSurface, defineCommand, type CommandSurfaceHost } from '@jini-ai/mcp/zod';

/** One hosted projection of the registered commands, with no command-specific wiring.
 * `resultScope` must come from the authenticated caller (principal + run), never model input;
 * without it oversized results stay inline instead of paging through read_tool_result. */
export function bindCommands<Caller>(descriptors: readonly ToolDescriptor[], host: Pick<CommandSurfaceHost<Caller>, 'dispatch' | 'resultScope'>) {
  return createCommandSurface<Caller>({
    dispatch: host.dispatch,
    resultScope: host.resultScope,
    commands: descriptors.map(descriptor => defineCommand({
      ...descriptor, description: descriptor.description ?? descriptor.id,
      input: descriptor.inputSchema ?? EMPTY_COMMAND_INPUT_SCHEMA, example: descriptor.inputExample,
      keywords: descriptor.metadata?.search?.keywords?.split(/\s+/),
      usageNotes: descriptor.usageNotes ?? (descriptor.inputExample
        ? 'Examples are illustrative. Use IDs and values from your current Jenzi view.' : undefined),
    })),
  });
}
