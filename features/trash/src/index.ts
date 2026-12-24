import type { AdminTrashPurgeReportDto } from '@jini-ai/core/contracts/site/cms-trash';

export type TrashPurgeReport = AdminTrashPurgeReportDto & { purgedAppIds: readonly string[] };
