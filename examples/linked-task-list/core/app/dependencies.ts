import { createBoardPort } from '../api.ts';
import type { HttpClient, Navigator } from '../ports.ts';
import { createBoardStore } from '../state.ts';
import type { Dependencies, Telemetry } from '../orchestrator.ts';

const noopTelemetry: Telemetry = { errors: { capture: () => {} }, observability: { record: () => {} } };

/** Composition-root extras: the face owns URL, history and back-button behavior. */
export type AppDependencies = Dependencies & { navigator: Navigator };

/** Bind platform transports and navigation at the composition root.
 * @param input - API origin, the face's HTTP client and navigator, and optional telemetry.
 * @returns Dependencies shared by the React and Expo orchestration.
 */
export function createDependencies({ origin, http, navigator, telemetry = noopTelemetry }: {
  origin: string; http: HttpClient; navigator: Navigator; telemetry?: Telemetry;
}): AppDependencies {
  return { api: createBoardPort({ origin, http }), store: createBoardStore(), telemetry, navigator };
}
