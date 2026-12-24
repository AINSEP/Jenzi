import { Button, Notice, Spinner } from '@jini-ai/ui-kit/react';
import { useExpoDownload } from './expo-download.hooks.ts';
import type { PreviewHost } from './host.ts';

/** The one Expo SDK download. Pass `auto` where the owner is looking at something that needs it. */
export function ExpoDownload({ id, host, auto = false }: { id: string; host: PreviewHost; auto?: boolean }) {
  const { status, error, download } = useExpoDownload({ id, host, auto });
  const failure = error || (status?.state === 'failed' && status.message);
  if (failure) return <div className="expo-download">
    <Notice>{failure}</Notice>
    <Button variant="secondary" onPress={download}>Try again</Button>
  </div>;
  if (status?.state === 'downloading') return <div role="status" className="expo-download phone-share-starting">
    <Spinner label="Downloading Expo" />
    <div>
      <p><strong>Downloading Expo, the software that runs phone previews…</strong></p>
      <p>The first time can take a few minutes.</p>
    </div>
  </div>;
  if (status?.state === 'needed' && !auto) return <div className="expo-download">
    <Button variant="secondary" onPress={download}>Download Expo for phone preview</Button>
  </div>;
  return null;
}
