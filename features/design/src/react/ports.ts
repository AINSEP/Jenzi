import type { ComponentType } from 'react';
import type { DesignOperations } from '../contract';

export interface DesignTransport {
  uploadReference(id: string, boardId: string, file: File): Promise<void>;
  referenceImageUrl(id: string, boardId: string, assetId: string): string;
  completeCapture(requestId: string, viewId: string, body: unknown, signal: AbortSignal): Promise<{ ok: boolean }>;
}

type PageDetails = {
  appId?: string; boardId?: string; screenId?: string; selection?: { type: 'screen' | 'board'; id: string };
};

export interface DesignHost {
  tools: <K extends keyof DesignOperations>(tool: K, input: DesignOperations[K]['input'], signal?: AbortSignal) => Promise<DesignOperations[K]['output']>;
  transport: DesignTransport;
  designPath: (id: string, boardId?: string, screenId?: string) => string;
  usePageDetails: (route: string, details: PageDetails) => void;
  Header: ComponentType<{ title: string; kicker?: string; description?: string }>;
}
