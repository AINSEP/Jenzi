import { LOCAL_HOST_DEFAULT_PERMISSIONS } from '@jini-ai/agent-runtime/native-tool-policy';

export const permissionsOn = LOCAL_HOST_DEFAULT_PERMISSIONS.capabilities;

/** Agent permissions start on. Tests of the bounded launch turn every switch off, as the owner can. */
export async function setPermissions(call, value) {
  for (const key of Object.keys(permissionsOn)) await call('chat.behavior.set', { key, value });
}
