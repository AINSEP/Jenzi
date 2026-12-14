export const stores = ['google-play-publishing', 'apple-app-store-publishing'] as const;
export type Store = typeof stores[number];
export type Version = '0.1.0' | '0.1.1';
export const effects = {
  manual: 'Upload first AAB to Play internal draft',
  draft: 'Submit repeat AAB to Play internal draft via EAS',
  upload: 'Upload IPA for Apple processing via EAS',
  group: 'Assign processed build to internal TestFlight group',
} as const;
export type Effect = keyof typeof effects;
export type Credential = { ready: boolean; accountRef: string; revision: string | null };
export type StoreView = {
  version: Version | null; guidance?: string; challenge: string; credential: Credential;
  status: 'idle' | 'unknown' | 'pending' | 'draft' | 'processing' | 'processed' | 'assigned';
  next: Effect | null;
};
