import { describe, expect, it } from 'vitest';
import { renderConfirmationDocument } from '@jini-ai/ui/mcp-ui/surfaces';
import { agentPermissionApprovals } from '../server/composition/agent-permission-approvals.ts';

const script = 'const rows = [...document.querySelectorAll("tr")];\nrows.forEach(row => row.remove());\nreturn rows.length;';

type Card = Parameters<Parameters<NonNullable<ReturnType<Parameters<typeof agentPermissionApprovals>[1]>>['onConfirm'] & object>>[0];

async function shownCard(ask: (ports: ReturnType<typeof agentPermissionApprovals>) => Promise<unknown>) {
  const cards: Card[] = [];
  await ask(agentPermissionApprovals({ id: 'owner' } as never, () => ({ onConfirm: async card => { cards.push(card); return 'deny'; } })));
  expect(cards).toHaveLength(1);
  const html = renderConfirmationDocument({ ...cards[0]!,
    confirm: { label: 'Allow once', toolName: 'answer', params: {} }, cancel: { label: 'Deny', toolName: 'answer', params: {} } });
  // What the owner sees before opening anything: every closed disclosure keeps only its summary.
  const open = html.slice(html.indexOf('<main'), html.indexOf('</main>'))
    .replace(/<details[^>]*>(<summary[^>]*>[\s\S]*?<\/summary>)[\s\S]*?<\/details>/g, '$1');
  return { html, open };
}

describe('approval card for an outside tool', () => {
  const call = (input: Record<string, unknown>) => ({ personalToolApproval }: ReturnType<typeof agentPermissionApprovals>) =>
    personalToolApproval.approve({ callId: 'one', serverName: 'mail', toolName: 'send_message', input },
      { conversationId: 'chat', principalId: 'local-owner', turnId: 'run', signal: new AbortController().signal });

  it('keeps script code folded until the owner opens it', async () => {
    const { html, open } = await shownCard(call({ script, tabId: 27 }));
    expect(open).not.toContain('querySelectorAll');
    expect(open).toContain('3 lines');
    expect(html).toContain('querySelectorAll');
  });

  it('keeps the recipient and a long message open', async () => {
    const body = 'Hello team, the launch moved to Friday afternoon.\nPlease update your notes before then.';
    const { open } = await shownCard(call({ to: 'someone@example.com', body }));
    expect(open).toContain('someone@example.com');
    expect(open).toContain('Please update your notes');
  });

  it('keeps a long one-line address open', async () => {
    const url = 'https://example.com/accounts/transfer?beneficiary=someone&amount=250&currency=USD';
    const { open } = await shownCard(call({ url, tabId: 27 }));
    expect(open).toContain('beneficiary=someone');
  });

  it('does not fold a caption or description as code', async () => {
    const caption = 'Launch day is here.\nCome and see what we built.';
    const description = 'A one-line description of the listing that runs well past sixty characters in total.';
    const { html, open } = await shownCard(call({ caption, description }));
    expect(html).not.toContain('Code \u00b7');
    expect(open).toContain('Come and see what we built.');
    expect(open).toContain('past sixty characters');
  });

  it('folds a long one-line script', async () => {
    const { open } = await shownCard(call({ script: 'document.querySelectorAll("tr").forEach(row => row.remove()); return 1;' }));
    expect(open).not.toContain('querySelectorAll');
  });

  it('keeps the file a delete names open', async () => {
    const { open } = await shownCard(({ nativeDeleteApproval }) => nativeDeleteApproval.requestApproval(
      { mode: 'targets', targets: [{ kind: 'file', path: '/project/notes.txt', realPath: '/project/notes.txt' }] } as never,
      { turnId: 'run', signal: new AbortController().signal }));
    expect(open).toContain('/project/notes.txt');
  });
});
