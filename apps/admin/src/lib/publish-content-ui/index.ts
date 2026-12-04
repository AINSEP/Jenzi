/**
 * @file Jenzi's local copy of Tovu's pure publish-content UI contract. Admin keeps the upstream
 * `@tovu/publish-content-ui` import path through matching TypeScript and Vite aliases.
 *
 * ## What belongs in this folder, and what does not
 *
 * Everything here is **pure TypeScript with no runtime dependency at all** — no React, no `node:*`,
 * no repo, no `planner.ts`. It holds the publish dialog's *semantics*: which rows a run writes, what
 * each outcome is called, and when the ceremony may advance. It lives in `apps/website` rather than
 * `apps/admin` because a second copy of those rules in the admin package could drift from
 * `planner.ts`'s real behaviour without anything going red.
 *
 * The React component and API hook remain under `features/publish-content`; this folder stays pure
 * TypeScript so Jenzi can refresh it from Tovu without pulling in Tovu's website package.
 */
export type {
  PublishContentConfirmResult,
  PublishContentExecuteResult,
  PublishContentOutcomeKind,
  PublishContentOutcomeRow,
  PublishContentPeerSummary,
  PublishContentPlanResult,
  PublishContentReport,
} from "./contract.js";

export type { PublishReportRow, PublishReportSummary, PublishRowDisposition } from "./report-rows.js";
export {
  countSelectedPublishing,
  publishRowDisposition,
  selectableRowKeys,
  summarizePublishReport,
  toPublishReportRows,
} from "./report-rows.js";

export type { PublishContentPhase } from "./phase.js";
export { canConfirmPlan, canRequestPlan, confirmationTokenFor, planOnScreen } from "./phase.js";
