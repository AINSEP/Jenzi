import { createBoardPort } from '../api.ts';
import { createBoardStore } from '../state.ts';
import type { Dependencies, Telemetry } from '../orchestrator.ts';

const noopTelemetry: Telemetry = { errors: { capture: () => {} }, observability: { record: () => {} } };

/** Bind platform transports and optional observability at the composition root.
 * @param input - API origin, fetch adapter and optional vendor-neutral telemetry.
 * @returns Dependencies shared by the React and Expo orchestration.
 */
export function createDependencies({ origin, fetcher, telemetry = noopTelemetry }: {
  origin: string; fetcher: typeof fetch; telemetry?: Telemetry;
}): Dependencies {
  return { api: createBoardPort({ origin, fetcher }), store: createBoardStore(), telemetry };
}
