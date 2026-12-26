import assert from 'node:assert/strict';

export const approvalCard = page => page.locator('[data-agent-element="chat-transcript"] [data-card-id]');
export const approvalOption = (page, name) => approvalCard(page).getByRole('radio', { name, exact: true });

export async function answerApproval(page, name, card = approvalCard(page)) {
  const option = card.getByRole('radio', { name, exact: true });
  const submit = card.getByRole('button', { name: 'Continue', exact: true });
  await option.waitFor();
  assert.equal(await card.count(), 1);
  assert.equal(await submit.isDisabled(), true, 'No answer is selected for the owner');
  await option.click();
  assert.equal(await option.isChecked(), true);
  await submit.click();
}
