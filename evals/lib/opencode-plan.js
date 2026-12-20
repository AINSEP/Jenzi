import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { opencodeEvalCase } from '../../features/chat/src/contract.ts';

const reviewedFile = fileURLToPath(new URL('../scenarios/web-react.json', import.meta.url));
const reviewedDigest = '1f7bc8e955589413901592af2a7ec473809c30b52850400c22d45be1a45617d4';

function reviewedPlan() {
  let contents;
  try { contents = readFileSync(reviewedFile); }
  catch { throw new Error('OPEN_CODE_PLAN_READ: Could not read the reviewed OpenCode plan.'); }
  if (createHash('sha256').update(contents).digest('hex') !== reviewedDigest) {
    throw new Error('OPEN_CODE_PLAN_CONTENT: The OpenCode plan must match the reviewed web-react plan.');
  }
  return JSON.parse(contents.toString('utf8'));
}

export function loadOpenCodePlan(file) {
  if (resolve(file) !== reviewedFile) {
    throw new Error('OPEN_CODE_PLAN_PATH: Use the checked-in web-react scenario path for OpenCode.');
  }
  return reviewedPlan();
}

export function assertOpenCodePlan(plan) {
  if (!isDeepStrictEqual(plan, { ...reviewedPlan(), scenario: opencodeEvalCase.scenario })) {
    throw new Error('OPEN_CODE_PLAN_CONTENT: The OpenCode plan must match the reviewed web-react plan.');
  }
}
