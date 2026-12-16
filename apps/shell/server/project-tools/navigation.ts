import { pagePaths } from '../../src/shared/shell-pages.ts';
import { openablePages } from './catalog.ts';
import { BadRequest } from './inputs.ts';
import type { AgentToolScope } from './scope.ts';

/** Honor direct stay-put instructions even if the model still calls apps.open. */
export function asksToStay(message: string) {
  const request = message.replace(/[’‘]/g, "'").replace(/"[^"\n]*"|“[^”\n]*”|`[^`]*`/g, ' ');
  return /\b(?:do not|don't|never|without)\s+(?:navigate(?: away)?|switch(?:ing)? (?:tabs|pages|views|windows)|(?:leave|change) (?:this|the current) (?:tab|page|view|screen|window)|move me)\b/i.test(request)
    || /(?<!do not )(?<!don't )(?<!never )\b(?:stay|remain)\s+(?:right\s+)?(?:here|(?:on|in)\s+(?:(?:this|the current|my current)\s+(?:tab|page|view|screen|window)|Code|Diff|Preview|Design|Board))\b/i.test(request)
    || /\b(?:keep me here|keep (?:this|the current) (?:tab|page|view|screen|window) (?:open|selected))\b/i.test(request);
}

function openShellPage({ args, scope, queued }: { args: Record<string, unknown>; scope: AgentToolScope; queued: boolean }) {
  const page = args.page as typeof openablePages[number];
  if (args.tab !== undefined && page !== 'settings') throw new BadRequest('The AI agent tab belongs to Settings.');
  const route = pagePaths[page] + (args.tab === 'agents' ? '?tab=agents' : '');
  if (queued) scope.onLanding?.({ type: 'navigate', route, actor: 'agent' });
  return { route, page, queued };
}

export function runShellNavigation({ tool, args, scope }: {
  tool: 'shell.open_page' | 'shell.back' | 'shell.forward'; args: Record<string, unknown>; scope: AgentToolScope;
}) {
  const queued = Boolean(scope.windowId && scope.onLanding && !asksToStay(scope.userMessage ?? ''));
  if (tool === 'shell.open_page') return openShellPage({ args, scope, queued });
  const direction = tool === 'shell.back' ? 'back' : 'forward';
  if (queued) scope.onLanding?.({ type: 'history', direction, actor: 'agent' });
  return { direction, queued };
}
