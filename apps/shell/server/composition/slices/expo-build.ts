import { ToolInputError } from '@jini-ai/core';
import { createEasBuilds, EasBuildInputError } from '@jenzi/preview/server';
import type { bindSecrets } from './secrets.ts';

/** Expo cloud development builds. The Expo access token comes from the Secrets page and never leaves the server. */
export function bindExpoBuild({ dataDir, secrets }: { dataDir: string; secrets: Pick<ReturnType<typeof bindSecrets>, 'openWellKnown'> }) {
  const builds = createEasBuilds({ dataDir, openToken: appId => secrets.openWellKnown('expo', appId) });
  const refuse = (error: unknown): never => {
    if (error instanceof EasBuildInputError) throw new ToolInputError({ message: error.message }, { cause: error });
    throw error;
  };
  return {
    start: (input: Parameters<typeof builds.start>[0]) => builds.start(input).catch(refuse),
    status: (input: Parameters<typeof builds.status>[0]) => builds.status(input).catch(refuse),
  };
}
