export const watchSourcePushReceipt = 'shipping.watch_push_receipt';

export type SourcePushReceipt = {
  repository: string;
  branch: string;
  revision: string;
  commitSha: string;
  commitUrl: string;
};
