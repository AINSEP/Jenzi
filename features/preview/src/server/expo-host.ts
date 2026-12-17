import type { runPhonePreview } from './expo-phone-lan.ts';
import type { Server } from 'node:net';
import type { PreviewOptions, InlineConfig, PreviewServer } from 'vite';

type Role = 'linked web' | 'Board API' | 'phone board' | 'Metro';

export interface PreviewPortPlan {
  allowsExact?(port: number): boolean;
  bind<T>(role: Role, start: (port: number) => T | Promise<T>, exact?: number):
    Promise<{ port: number; value: T; release: () => void }>;
}
export type PreviewPhoneRunner = (input: Omit<Parameters<typeof runPhonePreview>[0], 'portPlan' | 'listenTcp'>) => Promise<void>;
export type ListenTcp = (server: Server, port: number, host: string) => Promise<void>;

export type LinkedBoardPort<Board extends { tasks: readonly unknown[] }> = {
  initialBoard: Board;
  maxTitleLength: number;
  reduceBoard: (input: { board: Board; command: unknown; newId: string; titleLimit: number }) => Board;
};
export type ExpoHost<Board extends { tasks: readonly unknown[] }> = {
  linkedTemplate: string;
  /** Jenzi's own node_modules with react, react-dom and @jini-ai/ui at Expo's React: a Both app's Web face builds from it. */
  linkedWebModules: string;
  shellStaticRoot?: string;
  linkedBoard: LinkedBoardPort<Board>;
  listenTcp: ListenTcp;
  runPhone: PreviewPhoneRunner;
  serveStatic: (options: InlineConfig & { preview: PreviewOptions }) => Promise<PreviewServer>;
  enableStaticPreviewStorage: (html: string) => string;
  previewErrorScript: string;
  serverOrigin?: (id: string) => string | undefined;
  isAppId: (value: string) => boolean;
};
