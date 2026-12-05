import type { Files } from '../src/shared/contracts.ts';

export const appFiles: Files = {
  'package.json': JSON.stringify({ name: 'jenzi-react-app', private: true, type: 'module', scripts: { dev: 'vite', build: 'vite build' }, dependencies: { react: '19.2.4', 'react-dom': '19.2.4' }, devDependencies: { vite: '7.2.4' } }, null, 2) + '\n',
  'index.html': '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>React app</title><div id="root"></div><script type="module" src="/src/main.jsx"></script></html>\n',
};

const todoApp = `import { useState } from 'react';

export default function App() {
  const [tasks, setTasks] = useState([]);
  const [draft, setDraft] = useState('');
  const remaining = tasks.filter(task => !task.done).length;

  function addTask(event) {
    event.preventDefault();
    if (!draft.trim()) return;
    setTasks([...tasks, { id: Date.now(), title: draft.trim(), done: false }]);
    setDraft('');
  }

  return <main>
    <h1>Todo list</h1>
    <p>{remaining} {remaining === 1 ? 'task' : 'tasks'} left</p>
    <form onSubmit={addTask}>
      <input aria-label="New task" placeholder="Write a new task…" value={draft} onChange={event => setDraft(event.target.value)} />
      <button>Add task</button>
    </form>
    <ul>{tasks.map(task => <li key={task.id}>
      <label><input type="checkbox" checked={task.done} onChange={() => setTasks(tasks.map(item => item.id === task.id ? { ...item, done: !item.done } : item))} /> {task.title}</label>
      <button type="button" onClick={() => setTasks(tasks.filter(item => item.id !== task.id))}>Remove</button>
    </li>)}</ul>
  </main>;
}
`;

export function offlineTodoFiles(): Files {
  return {
    'src/main.jsx': "import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App.jsx';\nimport './styles.css';\n\ncreateRoot(document.getElementById('root')).render(<App />);\n",
    'src/App.jsx': todoApp,
    'src/styles.css': `* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; padding: clamp(1rem, 6vw, 4rem) 1rem; background: #eef3f8; color: #182838; font: 16px/1.55 system-ui, sans-serif; }
main { max-width: 34rem; margin: 0 auto; padding: clamp(1.25rem, 5vw, 2.25rem); border: 1px solid #d4dfe9; border-radius: 18px; background: white; box-shadow: 0 12px 35px #273a4d15; }
h1 { margin: 0 0 .25rem; line-height: 1.15; letter-spacing: -.035em; }
p { margin: .5rem 0 1.25rem; color: #435a6e; }
form, li { display: flex; gap: .65rem; align-items: center; }
input:not([type=checkbox]) { flex: 1; min-width: 0; padding: .65rem; border: 1px solid #bfcbd6; border-radius: 7px; font: inherit; }
button { padding: .65rem .85rem; border: 0; border-radius: 7px; background: #174c6e; color: white; font: inherit; cursor: pointer; }
ul { padding: 0; list-style: none; }
li { justify-content: space-between; padding: .5rem 0; border-top: 1px solid #dde6ed; }
`,
  };
}
