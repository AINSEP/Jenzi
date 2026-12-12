import { createBoardHostPort, createBoardPort } from '../api.ts';
import type { BoardHostPort, HttpClient, KeyValueStorage, Navigator } from '../ports.ts';
import { createBoardStore } from '../state.ts';
import type { Dependencies, Telemetry } from '../orchestrator.ts';

const noopTelemetry: Telemetry = { errors: { capture: () => {} }, observability: { record: () => {} } };

/** Composition-root extras the Board item form needs from each face. */
export type AppDependencies = Dependencies & {
  navigator: Navigator;
  storage: KeyValueStorage;
  host: BoardHostPort;
  clock: () => number;
  requestKey: () => string;
};

/** Bind platform transports, navigation, storage and request identity at the composition root.
 * @param input - API origin, the face's adapters and optional telemetry.
 * @returns Dependencies shared by the React and Expo orchestration.
 */
export function createDependencies({ origin, http, navigator, storage, host, clock = () => Date.now(), requestKey, telemetry = noopTelemetry }: {
  origin: string; http: HttpClient; navigator: Navigator; storage: KeyValueStorage; host?: BoardHostPort;
  clock?: () => number; requestKey: () => string; telemetry?: Telemetry;
}): AppDependencies {
  const api = createBoardPort({ origin, http });
  return {
    api, store: createBoardStore(), telemetry, navigator, storage,
    host: host ?? createBoardHostPort({ api, storage }), clock, requestKey,
  };
}
