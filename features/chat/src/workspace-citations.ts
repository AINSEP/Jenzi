import { isAssistantStepBoundary, type AgentEvent, type ChatMessage } from '@jini-ai/chat/core';
import type { CodeCitation } from './contract.ts';

/** Compare against trusted workspace names only. Never open or resolve the supplied URI on the host. */
export function resolveCitation(target: string, roots: readonly string[], files: object): CodeCitation | undefined {
  const match = /^([^?#]+)(?:#L([1-9]\d{0,7})(?:-L?([1-9]\d{0,7}))?)?$/.exec(target);
  if (!match || /%(?:2f|5c)/i.test(target)) return;
  let path: string;
  try { path = decodeURIComponent(match[1]); } catch { return; }
  if (path.startsWith('file:///')) {
    const root = roots.find(prefix => path.startsWith('file://' + prefix + '/'));
    if (!root) return;
    path = path.slice(('file://' + root + '/').length);
  }
  if (path.startsWith('./')) path = path.slice(2);
  if (/[\\:%?#\p{Cc}]/u.test(path) || path.split('/').some(part => !part || part === '.' || part === '..') || !Object.hasOwn(files, path)) return;
  if (!match[2]) return { path };
  const start = Number(match[2]);
  const end = Number(match[3] ?? match[2]);
  return end >= start ? { path, start, end } : undefined;
}

export function citationLabel({ path, start, end }: CodeCitation) {
  const name = path.split('/').at(-1);
  if (!start) return name;
  return end && end !== start ? `${name} · lines ${start}–${end}` : `${name} · line ${start}`;
}

// A private projection key cannot be supplied by serialized chat history or a provider.
const citations = Symbol('workspace citations');
type DisplayMessage = ChatMessage & { [citations]?: string[] };
export const citationTargets = (message: DisplayMessage) => message[citations] ?? [];

function projectText(text: string, targets?: Set<string>) {
  return text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|(?<!!)\[([^\]\n]+)\]\(([^()\n]+)\)/gu,
    (original, label?: string, target?: string) => {
      if (!target || !label) return original;
      if (!/^file:\/\//i.test(target) && !/^(?:\.\/)?[\w%-][\w./%-]*\.[\w-]+(?:#L\d+(?:-L?\d+)?)?$/.test(target)) return original;
      if (targets && targets.size < 32) targets.add(target);
      return /^(?:file:\/\/|\/)/i.test(label) ? 'Workspace file' : label;
    });
}

/** A Markdown link can straddle streamed text deltas. Preserve tool and card boundaries. */
function projectEvents(events: AgentEvent[]) {
  const projected: AgentEvent[] = [];
  let text = '';
  function flush() {
    if (text) projected.push({ kind: 'text', text: projectText(text) });
    text = '';
  }
  for (const event of events) {
    if (event.kind === 'text') text += event.text;
    else {
      if (isAssistantStepBoundary({ event })) flush();
      projected.push(event);
    }
  }
  flush();
  return projected;
}

export function displayCitations(message: ChatMessage): DisplayMessage {
  if (message.role !== 'assistant' || !message.content.includes('](')) return message;
  const targets = new Set<string>();
  const content = projectText(message.content, targets);
  return !targets.size ? message : { ...message, content, [citations]: [...targets],
    events: message.events && projectEvents(message.events) };
}
