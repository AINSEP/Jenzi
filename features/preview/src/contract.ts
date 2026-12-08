export type PreviewArtifact = { key: string; revision: string } & ({ html: string } | { expoUrl: string; webUrl?: string; nativeCommand?: string });
export type PreviewRuntimeReport = { kind: 'error' | 'unhandledrejection' | 'render'; message: string };
// A rejected build-gated edit never receives a committed revision.
export type PreviewBuildStatus = { revision: string | null; ok: boolean; error?: string };
export type PreviewObservation = { shownRevision: string | null; runtimeErrors: PreviewRuntimeReport[]; observed: boolean };
export type PreviewStatus = PreviewObservation & { lastBuild: PreviewBuildStatus | null };
export type PreviewView = { artifact: PreviewArtifact | null; error?: string; needsExpoSdk?: true; leaseVersion?: number };
export type PreviewRepairState = {
  offer?: string;
  diagnostic?: string;
  outcome?: 'running' | 'stopped' | 'unverified';
};

export type PreviewPlatform = 'react' | 'expo' | 'linked';
export type PreviewRevision = { readonly revisionId: string; readonly generation: number };
export type BuiltPreview = { preview: string | null; reservation?: {
  url: string; webUrl?: string; api?: string;
  activate: (revision: PreviewRevision) => Promise<boolean>; release: () => Promise<void>;
} };
