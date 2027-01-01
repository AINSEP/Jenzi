import type { ExecutionConfig, ExecutionPort } from '@jini-ai/core/contracts/execution';

export type Stored = { isSet: boolean; masked: string | null; baseUrl: string | null; protocol: string | null; providerId: string | null };

export interface ExecutionClient extends Pick<ExecutionPort, 'listModels' | 'testConnection'> {
  load(): Promise<ExecutionConfig>;
  save(next: ExecutionConfig, previous: ExecutionConfig): Promise<string[]>;
  loadStoredCredential(): Promise<Stored>;
  saveCredential(input: Pick<ExecutionConfig['byok'], 'protocol' | 'providerId' | 'baseUrl'> & { apiKey?: string }): Promise<Stored>;
  disconnect(): Promise<unknown>;
  inventory(rescan: boolean, signal: AbortSignal): Promise<Response>;
}
