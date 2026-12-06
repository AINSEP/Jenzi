export const designs = [
  { id: 'original', name: 'Original', kicker: '' },
  { id: 'ledger', name: 'Ledger', kicker: 'The working list' },
  { id: 'console', name: 'Console', kicker: 'Workspace / Overview' },
  { id: 'pinboard', name: 'Pinboard', kicker: 'The team checklist' },
] as const;

// Layout selection is independent of the shared Board appearance and writes.
export function designFrom(value: string | null) {
  return designs.find(({ id }) => id === value)?.id ?? 'original';
}
