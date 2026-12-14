import { Button } from '@jini-ai/ui-kit/react';
import type { PreviewHost } from './host.ts';
import { useExpoDownloadApproval } from './hooks.ts';

/** Host only the fixed server-rendered Jini approval card. App preview frames cannot answer it. */
export function ExpoDownloadApproval({ id, host, compact }: { id: string; host: PreviewHost; compact?: boolean }) {
  const { frame, html, height, error, canRetry, retry } = useExpoDownloadApproval({ id, host });
  const card = <>
    {error && <p role="alert">{error}</p>}
    {html ? <iframe ref={frame} title="Expo download approval" sandbox="allow-scripts" srcDoc={html} style={{ height }} />
      : canRetry && <Button variant="secondary" onPress={retry}>Set up Expo preview</Button>}
  </>;
  return <div className="expo-download-approval">
    {compact && !error ? <details><summary>Download Expo for Phone</summary>{card}</details> : card}
  </div>;
}
