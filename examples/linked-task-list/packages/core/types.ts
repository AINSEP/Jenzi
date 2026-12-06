export type ThemeId = 'glass' | 'light' | 'bold' | 'pastel';
export type Filter = 'all' | 'open' | 'done';
export type TaskFields = Readonly<Record<string, string | number | boolean>>;
export type Task = Readonly<{ id: string; title: string; done: boolean; label: 'Design' | 'Build' | 'Review' | 'Inbox'; fields?: TaskFields }>;
export type Board = Readonly<{ revision: number; theme: ThemeId; tasks: readonly Task[] }>;
export type Command =
  | { type: 'add'; title: string; fields?: TaskFields }
  | { type: 'set'; id: string; fields: TaskFields }
  | { type: 'toggle'; id: string }
  | { type: 'theme'; id: ThemeId };

export type BoardPort = {
  read: () => Promise<Board>;
  write: (command: Command) => Promise<Board>;
};
export type BoardStore = {
  read: () => Board | null;
  subscribe: (notify: () => void) => () => void;
  accept: (snapshot: Board) => void;
};

export type ErrorPort = { capture: (error: unknown, context: { operation: string; componentStack?: string }) => void };
export type ObservabilityPort = { record: (event: { operation: string; result: 'ok' | 'failed'; elapsedMs: number }) => void };
export type Telemetry = { errors: ErrorPort; observability: ObservabilityPort };
export type Feedback = { tone: 'error'; message: string };
export type BoardModel = {
  board: Board | null;
  visible: readonly Task[];
  total: number;
  completed: number;
  progress: number;
  filter: Filter;
  setFilter: (filter: Filter) => void;
  draft: string;
  setDraft: (draft: string) => void;
  pending: boolean;
  feedback: Feedback | null;
  retry: () => Promise<void>;
  add: () => Promise<void>;
  toggle: (id: string) => Promise<void>;
  chooseTheme: (id: ThemeId) => Promise<void>;
};
