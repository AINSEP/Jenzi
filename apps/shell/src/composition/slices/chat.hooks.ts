import { useCallback } from 'react';
import type { AgentReply, AppSummary, WorkspaceSnapshot } from '../../shared/contracts';

export function useAssistantDockResult(onReply?: (reply: AgentReply) => void) {
  return useCallback((kind: 'app' | 'workspace', data: string) => {
    if (kind === 'app') onReply?.({ text: '', app: JSON.parse(data) as AppSummary });
    else onReply?.({ text: '', workspace: JSON.parse(data) as WorkspaceSnapshot });
  }, [onReply]);
}
