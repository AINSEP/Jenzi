import type { IpcMainInvokeEvent, WebContents } from 'electron';

export function isOwnerShellUrl(candidate: string, origin: string, paths: readonly string[]) {
  const url = URL.parse(candidate);
  return url?.origin === origin && paths.includes(url.pathname);
}

export function createOwnerFrameGuard({ ownerContents, origin, paths }: {
  ownerContents: () => WebContents | undefined; origin: string; paths: readonly string[];
}) {
  const shellUrl = (url: string) => isOwnerShellUrl(url, origin, paths);
  function owns(contents: WebContents | null, url: string) {
    return !!contents && contents === ownerContents() && !contents.isDestroyed() && shellUrl(url);
  }
  return {
    shellUrl, owns,
    fromOwner(event: IpcMainInvokeEvent) {
      const frame = event.senderFrame;
      return !!frame && owns(event.sender, frame.url) && frame === event.sender.mainFrame;
    },
  };
}
