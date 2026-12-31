import { dispatchTiming } from '../call-timings.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createSkillsService, skillsWorkspaceId } from '@jenzi/skills';
import { bindSkillsTools } from '@jenzi/skills/tools';
import { MAX_SKILL_BYTES, SkillInputError } from '@jini-ai/agentic/skills/install';
import { buildSkillToolRegistrations } from '@jini-ai/agentic/skills/site/tool-registrations';
import type { InstalledSkillToolSource } from '@jini-ai/agentic/skills/tools';
import { skillListRoute } from '@jini-ai/cms/admin-http/routes/skills/list';
import { skillFilesRoute } from '@jini-ai/cms/admin-http/routes/skills/files';
import { skillGuidanceRoute } from '@jini-ai/cms/admin-http/routes/skills/guidance';
import { skillInstallRoute } from '@jini-ai/cms/admin-http/routes/skills/install';
import { skillSetEnabledRoute } from '@jini-ai/cms/admin-http/routes/skills/set-enabled';
import { skillUninstallRoute } from '@jini-ai/cms/admin-http/routes/skills/uninstall';
import { hostedJsonRoute, jsonErrorResponse, jsonResponse, ok, recordRouteIncident, type JsonRouteSpec } from '@jini-ai/core/contracts/server';
import { rejectRoute, RouteRefusalError } from '@jini-ai/core/errors/route-refusal';
import { createNodeDispatcher, sendWebResponse } from '@jini-ai/http-kit/node-bridge';
import type { ShellObservability } from '../observability.ts';
import { timedClients } from '../call-timings.ts';
import { routeHost } from '../../daemon-http.ts';

export { isSkillsTool, skillsCapabilities, skillsEffects } from '@jenzi/skills/tools';
export type SkillsManagementTools = ReturnType<typeof bindSkillsTools>;

export async function bindSkills({ dataDir, origin, ownerId, observability, skillFetch }: {
  dataDir: string; origin: string; ownerId: string; observability: ShellObservability; skillFetch?: typeof fetch;
}) {
  const { reporter, outbound } = observability;
  const service = await createSkillsService(dataDir, skillFetch, timedClients(outbound));
  const dispatcher = createNodeDispatcher({}, { reporter });
  const expectedHost = new URL(origin).host;
  const daemonHost = routeHost(() => Number(new URL(origin).port), reporter);
  const host = { ...daemonHost, jsonBodyMaxBytes: 2 * MAX_SKILL_BYTES,
    context: { ...daemonHost.context, errors: { reporter, observability: outbound } } };
  const workspaceId = skillsWorkspaceId;
  const isSkillInputError = ({ err }: { err: unknown }) => err instanceof SkillInputError;

  // Tovu mounts the six unchanged CMS specs behind admin ports. Here the same-origin Node gate
  // establishes the local owner before the request enters the dispatcher.
  function mount<I, O, D>(spec: JsonRouteSpec<I, O, D, { id: string }>, deps: D) {
    dispatcher.server.route(hostedJsonRoute({ spec: { ...spec, ports: {
      workspace: ({ raw }) => {
        if (raw.params.workspaceId !== workspaceId) rejectRoute({ status: 404, error: 'Workspace not found.' });
      },
      authenticate: () => ({ id: ownerId }),
      authorize: ({ context, permission }) => {
        if (context?.id !== ownerId || permission !== 'admin.assistant.use') rejectRoute({ status: 403, error: 'Skills access not allowed.' });
      },
      onError: ({ error }) => error instanceof RouteRefusalError ? jsonResponse(error.response)
        : jsonErrorResponse({ error: recordRouteIncident({ error, reporter, step: 'Manage local skills',
          message: 'Jenzi could not finish this Skills request. Try again.' }) }),
    } }, deps, host }));
  }
  mount({ ...skillListRoute, async handle(args, options) {
    // The 0.7.8 Node adapter serializes RouteReply as JSON. Tovu's Express adapter unwraps it.
    // Jenzi's loopback list is uncached, so request the ordinary body from the same CMS spec.
    const result = await skillListRoute.handle({ ...args, input: { ifNoneMatch: undefined } }, options);
    if (!result.ok) return result;
    if (!result.value.body) throw new Error('Skills listing returned no body.');
    return ok({ value: result.value.body });
  } }, { workspaceId, listManagedSkills: service.list });
  mount(skillFilesRoute, { workspaceId, loadSkillSources: service.loadSkillSources, readSkillFiles: service.readSkillFiles,
    fileLimits: service.fileLimits, installRecordFileName: service.installRecordFileName });
  mount(skillGuidanceRoute, { workspaceId, loadSkillSources: service.loadSkillSources, isSkillInputError,
    skillRegistrations: { build: ({ source }: { source: InstalledSkillToolSource }) => buildSkillToolRegistrations({
      sources: [source], withExtensionApprovalPolicy: service.withExtensionApprovalPolicy,
    })[0] } });
  mount(skillInstallRoute, { workspaceId, isSkillInputError, installSkill: service.install });
  mount(skillSetEnabledRoute, { workspaceId, isSkillInputError, setSkillEnabled: service.setEnabled });
  mount(skillUninstallRoute, { workspaceId, isSkillInputError, uninstallSkill: service.remove });
  return {
    service,
    bindManagementTools: () => bindSkillsTools(service, ownerId),
    matches: (path: string) => /^\/api\/admin\/v1\/workspaces\/[^/]+\/skills(?:\/|$)/.test(path),
    handle(incoming: IncomingMessage, out: ServerResponse) {
      const headers = incoming.headers;
      if (headers.host !== expectedHost || headers['sec-fetch-site'] !== 'same-origin'
        || (headers.origin !== undefined && headers.origin !== origin)
        || (incoming.method !== 'GET' && headers.origin !== origin) || headers.authorization !== undefined) {
        return sendWebResponse({ res: out, response: jsonResponse({ status: 403,
          body: { error: 'Skills requires the local Jenzi shell.' } }) });
      }
      out.setHeader('Cache-Control', 'no-store');
      return dispatcher.handle({ incoming, out }, dispatchTiming(out, origin));
    },
  };
}
