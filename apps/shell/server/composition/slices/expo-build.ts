import { ToolInputError } from '@jini-ai/core';
import { createEasBuilds, EasBuildFault, EasBuildInputError, type EasRunner } from '@jenzi/preview/server';
import { refreshPhoneOutputLock } from '../../dependencies.ts';
import type { bindSecrets } from './secrets.ts';
export { EasBuildFault, type EasRunner };
export { buildName, buildTarget, buildTargetChoices, platformNames } from '@jenzi/preview/server';

/** Expo cloud development builds. The Expo access token comes from the Secrets page and never leaves the server. */
export function bindExpoBuild({ dataDir, secrets, run }: {
  dataDir: string; secrets: Pick<ReturnType<typeof bindSecrets>, 'openWellKnown'>; run?: EasRunner;
}) {
  const builds = createEasBuilds({ dataDir, openToken: appId => secrets.openWellKnown('expo', appId), run, refreshLock: refreshPhoneOutputLock });
  const refuse = (error: unknown): never => {
    if (error instanceof EasBuildFault) throw error;
    if (error instanceof EasBuildInputError) throw new ToolInputError({ message: error.message }, { cause: error });
    throw error;
  };
  return {
    usage: () => builds.usage().catch(refuse),
    review: (id: string) => builds.review(id).catch(refuse),
    start: (input: Parameters<typeof builds.start>[0]) => builds.start(input).catch(refuse),
    status: (input: Parameters<typeof builds.status>[0]) => builds.status(input).catch(refuse),
  };
}
