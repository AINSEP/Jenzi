import { fail, type credentialFile, type Row } from './vault.ts';

/**
 * Move one app's token to all apps, inside the caller's locked write: a throw leaves the file as it was.
 * `replaceId` names the all-apps token the person chose to give up; nothing else is ever overwritten.
 */
export async function shareWithAllApps(rows: Row[], { index, replaceId }: { index: number; replaceId?: unknown },
  { open, seal }: Pick<ReturnType<typeof credentialFile>, 'open' | 'seal'>) {
  const row = rows[index]!;
  const prior = rows.find(other => !other.appId && other.name === row.name);
  if (prior?.id !== replaceId) {
    return fail(replaceId === undefined ? 'A token with this name is already saved for all apps. Choose which one to keep.'
      : 'The saved token changed. Reload the list and try again.');
  }
  const { value, fields } = await open(row);
  // The ID stays, so a connection that points at this token keeps working.
  const next = await seal({ id: row.id, name: row.name }, value, fields);
  rows[index] = next;
  if (prior) rows.splice(rows.indexOf(prior), 1);
  return next;
}
