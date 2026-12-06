import { useBoard } from './hooks.ts';
import { summarize, taskTitle } from './logic.ts';
import type { BoardModel, BoardPort, BoardStore, Telemetry } from './types.ts';

export { filters, maxTitleLength } from './logic.ts';
export type { BoardModel, Telemetry, ThemeId } from './types.ts';
export type Dependencies = { api: BoardPort; store: BoardStore; telemetry: Telemetry };

/** Compose the task feature for either React surface.
 * @param deps - Adapters bound at the app root.
 * @returns Render-ready board model and intents.
 */
export function useTaskList(deps: Dependencies): BoardModel {
  const board = useBoard({ ...deps, normalize: taskTitle });
  return { ...board, ...summarize(board) };
}
