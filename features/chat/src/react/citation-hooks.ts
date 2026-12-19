import { useEffect, useState } from 'react';
import type { ChatMessage } from '@jini-ai/chat/core';
import type { ChatInvoke, CodeCitation } from '../contract.ts';
import { citationTargets } from '../workspace-citations.ts';

export function useCitationChips(message: ChatMessage, appId: string | undefined, invoke: ChatInvoke) {
  const targets = citationTargets(message);
  const key = targets.length && appId ? JSON.stringify({ appId, targets }) : '';
  const [result, setResult] = useState<{ key: string; links: CodeCitation[] }>();
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    void invoke('chat.file_links', JSON.parse(key), controller.signal).then(links => {
      if (!controller.signal.aborted) setResult({ key, links });
    }).catch(() => {
      // A removed or unavailable workspace leaves the citation as plain text.
      if (!controller.signal.aborted) setResult({ key, links: [] });
    });
    return () => controller.abort();
  }, [invoke, key]);
  return result?.key === key ? result.links : [];
}
