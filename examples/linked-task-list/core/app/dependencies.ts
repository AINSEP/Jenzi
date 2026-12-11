import { createBoardPort } from '../api.ts';
import type { HttpClient } from '../ports.ts';
import { createBoardStore } from '../state.ts';
import type { Dependencies, Telemetry } from '../orchestrator.ts';

const noopTelemetry: Telemetry = { errors: { capture: () => {} }, observability: { record: () => {} } };

/** Bind platform transports and optional observability at the composition root.
 * @param input - API origin, the face's HTTP client and optional vendor-neutral telemetry.
 * @returns Dependencies shared by the React and Expo orchestration.
 */
export function createDependencies({ origin, http, telemetry = noopTelemetry }: {
  origin: string; http: HttpClient; telemetry?: Telemetry;
}): Dependencies {
  return { api: createBoardPort({ origin, http }), store: createBoardStore(), telemetry };
}
