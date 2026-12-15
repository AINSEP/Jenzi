import type { Board, Command, Filter, Task, TaskFields, ThemeId } from './types.ts';

export const themeIds = ['glass', 'light', 'bold', 'pastel'] as const satisfies readonly ThemeId[];
export const filters = [
  { id: 'all', label: 'All tasks' }, { id: 'open', label: 'To do' }, { id: 'done', label: 'Done' },
] as const satisfies readonly { id: Filter; label: string }[];
export const maxTitleLength = 100;

export const initialBoard: Board = {
  revision: 0, theme: 'glass', tasks: [
    { id: 'brief', title: 'Write the launch brief', done: false, label: 'Design' },
    { id: 'mobile', title: 'Review the mobile layout', done: false, label: 'Review' },
    { id: 'staging', title: 'Connect the staging API', done: false, label: 'Build' },
    { id: 'kickoff', title: 'Share kickoff notes', done: true, label: 'Inbox' },
  ],
};

/** Select tasks and compute progress without changing the board.
 * @param input - Current board and filter.
 * @returns Visible tasks and overall progress.
 */
export function summarize({ board, filter }: { board: Board | null; filter: Filter }): Pick<
  import('./types.ts').BoardModel, 'visible' | 'total' | 'completed' | 'progress'
> {
  const tasks = board?.tasks ?? [];
  const completed = tasks.filter((task) => task.done).length;
  return {
    total: tasks.length, completed, progress: tasks.length ? Math.round(completed * 100 / tasks.length) : 0,
    visible: filter === 'all' ? tasks : tasks.filter((task) => task.done === (filter === 'done')),
  };
}

/** Validate a task title at the UI and service boundaries.
 * @param input - Untrimmed task title.
 * @returns The normalized title, or null for invalid input.
 */
export function taskTitle({ title, titleLimit = maxTitleLength }: { title: unknown; titleLimit?: number }): string | null {
  if (typeof title !== 'string') return null;
  const clean = title.trim();
  return clean.length && clean.length <= titleLimit ? clean : null;
}

function validField(value: unknown) {
  return typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)
    || typeof value === 'string' && value.length <= 500;
}

function taskFields(value: unknown): TaskFields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError('Task fields must be an object.');
  const entries = Object.entries(value);
  if (entries.length > 8) throw new RangeError('A task supports at most eight fields.');
  for (const [key, field] of entries) {
    if (!/^[a-z][A-Za-z0-9]{0,31}$/.test(key)
      || !validField(field)) {
      throw new RangeError('Invalid task field name or value.');
    }
  }
  return Object.fromEntries(entries);
}

function newTask({ command, newId, titleLimit }: {
  command: Extract<Command, { type: 'add' }>; newId: string; titleLimit: number;
}): Task {
  const title = taskTitle({ title: command.title, titleLimit });
  if (!title) throw new RangeError(`Enter a task title of 1–${titleLimit} characters.`);
  const fields = command.fields === undefined ? undefined : taskFields(command.fields);
  return { id: newId, title, done: false, label: 'Inbox', ...(fields === undefined ? {} : { fields }) };
}

function requireTask({ tasks, id }: { tasks: readonly Task[]; id: string }): Task {
  const task = tasks.find(row => row.id === id);
  if (!task) throw new RangeError('Task not found.');
  return task;
}

/** Apply one validated command to a board.
 * @param input - Board, command and injected new-task ID.
 * @returns Updated board with a monotonically increasing revision.
 */
export function reduceBoard({ board, command, newId, titleLimit = maxTitleLength }: {
  board: Board; command: Command; newId: string; titleLimit?: number;
}): Board {
  let tasks: readonly Task[] = board.tasks;
  let theme = board.theme;
  if (command.type === 'add') {
    tasks = [newTask({ command, newId, titleLimit }), ...tasks];
  } else if (command.type === 'set') {
    const task = requireTask({ tasks, id: command.id });
    const fields = taskFields({ ...task.fields, ...taskFields(command.fields) });
    tasks = tasks.map((row) => row.id === command.id ? { ...row, fields } : row);
  } else if (command.type === 'toggle') {
    requireTask({ tasks, id: command.id });
    tasks = tasks.map((task) => task.id === command.id ? { ...task, done: !task.done } : task);
  } else if (command.type === 'theme' && themeIds.includes(command.id)) {
    if (theme === command.id) return board;
    theme = command.id;
  } else throw new RangeError('Unsupported board command.');
  return { revision: board.revision + 1, tasks, theme };
}
