import { setPermissions } from '../../apps/shell/e2e/fixtures/agent-permissions.mjs';

/** Full CLI access starts on for owners. AI cases turn it off, so a model under test reaches only Jenzi's tools. */
export async function restrictAgentAccess({ call, agents, engine }) {
  if (agents.find(agent => agent.id === engine)?.fullCliAccessOnly) return;
  await setPermissions(call, false);
}
