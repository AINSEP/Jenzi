import { useEffect } from 'react';
import type { ChatMessage } from '@jini-ai/chat/core';
import type { CodeCitation } from '../contract.ts';
import type { ChatDockPorts } from './ports.ts';

export type SavedFileActions = Map<string, Map<string, () => void>>;

export function bindSavedFiles(actions: SavedFileActions, runId: string, files: CodeCitation[], open: (file: CodeCitation) => void) {
  const records = new Map<string, () => void>();
  for (const { fileId, path } of files) {
    if (fileId) records.set(fileId, () => open({ path }));
  }
  actions.set(runId, records);
  return () => {
    if (actions.get(runId) === records) actions.delete(runId);
  };
}

export function useSavedFiles(actions: SavedFileActions, message: ChatMessage, appId: string | undefined,
  thread: string | null | undefined, { invoke, openCode }: Pick<ChatDockPorts, 'invoke' | 'openCode'>) {
  const runId = message.role === 'assistant' && message.content.includes('#run-file/') ? message.runId : undefined;
  useEffect(() => {
    if (!appId || !thread || !runId) return;
    const controller = new AbortController();
    let release: (() => void) | undefined;
    void invoke('chat.file_links', { appId, thread, runId }, controller.signal).then(files => {
      if (!controller.signal.aborted) release = bindSavedFiles(actions, runId, files, file => openCode(appId, file));
    }).catch(() => {
      // An unavailable receipt leaves the link without an action.
    });
    return () => { controller.abort(); release?.(); };
  }, [actions, appId, thread, runId, message.runStatus, invoke, openCode]);
}
