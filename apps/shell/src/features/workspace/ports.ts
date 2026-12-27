export type AppTestOutcome = {
  status: 'empty' | 'unsupported' | 'busy' | 'passed' | 'failed';
  message: string;
};

export type WorkspaceTestPort = {
  request: (input: { id: string }) => Promise<AppTestOutcome>;
};
