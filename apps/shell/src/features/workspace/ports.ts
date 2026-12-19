export type AppTestReview = {
  status: 'approval'; token: string; app: string; revision: string; script: string; tests: string[];
};
export type AppTestOutcome = {
  status: 'empty' | 'unsupported' | 'declined' | 'cancelled' | 'invalid' | 'expired' | 'busy' | 'stale' | 'passed' | 'failed';
  message: string;
};

/** The shell binds each review, execution and cancellation to the owning window. */
export type WorkspaceTestPort = {
  warning: string;
  request: (input: { id: string; token?: string; cancel?: true }) => Promise<AppTestReview | AppTestOutcome>;
};
