// Ledger is the default (owner choice, 2026-12-10). The other three stay one select away.
export const designs = [
  { id: 'ledger', name: 'Ledger', kicker: 'The working list' },
  { id: 'console', name: 'Console', kicker: 'Workspace / Overview' },
  { id: 'pinboard', name: 'Pinboard', kicker: 'The team checklist' },
  { id: 'original', name: 'Original', kicker: '' },
] as const;

export type DesignId = (typeof designs)[number]['id'];
export const defaultDesign: DesignId = 'ledger';

// Layout selection is independent of the shared Board appearance and writes.
export function designFrom({ value }: { value: string | null }): DesignId {
  return designs.find(({ id }) => id === value)?.id ?? defaultDesign;
}
