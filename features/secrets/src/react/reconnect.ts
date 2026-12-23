import type { SecretMetadata } from '../shared';

/** Whether saving this token changes one a Cloudflare connection uses. An app's first own token
 *  takes over from the all-apps one, so that one counts until the app has its own. */
export function reconnectsOnSave(rows: readonly SecretMetadata[], { name, appId }: { name: string; appId?: string }) {
  const named = rows.filter(row => row.name === name);
  const current = named.find(row => row.appId === appId) ?? named.find(row => !row.appId);
  return !!current?.cloudflare;
}
