import { randomUUID } from 'node:crypto';
import { addCustomAnswerFields, createAskChoiceAnswerTicketStore, CUSTOM_CHOICE_VALUE,
  splitCustomAnswer, type AskChoiceQuestion } from '@jini-ai/mcp/tools/ask-choice';
import { renderFormDocument } from '@jini-ai/ui/mcp-ui/surfaces';
import { BadRequest, type AgentToolScope } from './project-tools.ts';

type Confirm = NonNullable<AgentToolScope['onConfirmPackages']>;
type PackageOffer = Parameters<Confirm>[0];
type Decision = Awaited<ReturnType<Confirm>>;
const toolName = 'workspace.confirmation_answer';
const answerKeys = new Set(['token', 'windowId', 'decision', 'selections', 'customAnswer']);

function packageQuestion({ title, description, packages }: PackageOffer) {
  const options = packages.map(({ name, version }) => ({ value: name, label: version ? name + '@' + version : name }));
  return {
    title, description,
    multiSelect: { label: 'Packages', value: options.map(option => option.value), options },
    actions: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
  } as const satisfies AskChoiceQuestion;
}

type Question = ReturnType<typeof packageQuestion>;

function render(question: Question, registry: string, params: { token: string; windowId: string }) {
  const [approve, deny] = question.actions;
  return renderFormDocument({
    title: question.title, description: question.description, details: [{ label: 'Registry', value: registry }],
    fields: addCustomAnswerFields({
      fields: [{ kind: 'multi-enum', name: 'selections', required: true, ...question.multiSelect }],
      copy: { choiceLabel: 'Something else', answerLabel: 'Message for the assistant',
        answerPlaceholder: 'Select Something else to send a note instead of installing.' },
    }),
    toolName, submitLabel: approve.label, baseParams: { ...params, __choiceAction: approve.id },
    cancel: { label: deny.label, toolName, params: { ...params, __choiceAction: deny.id } },
  });
}

// Jini consumes a ticket on any redemption attempt. Reject malformed callbacks
// before redeeming so they cannot spend the real owner's outstanding decision.
function selection(question: Question, input: Record<string, unknown>): Decision {
  if (Object.keys(input).some(key => !answerKeys.has(key))) throw new BadRequest('Unknown package approval field.');
  const { selections, customAnswer } = input;
  if (input.decision === 'deny' && selections === undefined && customAnswer === undefined) {
    return { decision: 'deny', selections: [] };
  }
  const offered = new Set(question.multiSelect.value);
  if (input.decision !== 'approve' || !Array.isArray(selections) || !selections.length ||
      selections.length > offered.size + 1 || new Set(selections).size !== selections.length ||
      selections.some(value => typeof value !== 'string' || (value !== CUSTOM_CHOICE_VALUE && !offered.has(value))) ||
      (customAnswer !== undefined && typeof customAnswer !== 'string')) {
    throw new BadRequest('Choose from the listed packages or deny the request.');
  }
  const { split } = splitCustomAnswer({ question, params: { selections, customAnswer } });
  if (selections.includes(CUSTOM_CHOICE_VALUE)) {
    if (!split.freeText) throw new BadRequest('Enter a message for Something else.');
    return { decision: 'message', selections: [], freeText: split.freeText };
  }
  if (typeof customAnswer === 'string' && customAnswer.trim()) throw new BadRequest('Select Something else to send your message.');
  return { decision: 'approve', selections };
}

export function createPackageChoices(ttlMs: number) {
  const tickets = createAskChoiceAnswerTicketStore({ now: Date.now, newTicketId: () => randomUUID(), ttlMs });
  return (offer: PackageOffer, ownerId: string, windowId: string, replyId?: string) => {
    const principalId = JSON.stringify([ownerId, windowId, replyId]);
    const question = packageQuestion(offer);
    const token = tickets.mint({ principalId, question });
    const redeem = (selections: string[]) => tickets.redeem({ ticket: token, principalId, params: { selections } });
    return {
      token, html: (recipient = windowId) => render(question, offer.registry, { token, windowId: recipient }),
      answer(input: Record<string, unknown>) {
        const decision = selection(question, input);
        if (!redeem(decision.selections)) throw new BadRequest('This package request expired or was already answered.');
        return decision;
      },
      close: () => redeem([]),
    };
  };
}
