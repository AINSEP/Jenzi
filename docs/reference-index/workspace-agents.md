# Workspace agents

Source revision `14df84ade8d8e830a5f1b15e99245c87d312e586`

Paths are relative to the reference source tree at this revision.

| Area | Source | What to look for |
| --- | --- | --- |
| Workspace data | `server/prisma/schema.prisma` | Workspace links to members, documents, threads and agent invocations. Chat and agent model settings have separate fields. |
| Workspace access | `server/endpoints/workspaces.js` and `server/models/workspaceUsers.js` | Workspace routes and membership lookup in multi-user mode. |
| Invocation | `server/models/workspaceAgentInvocation.js` and `server/endpoints/agentWebsocket.js` | The invocation record carries the workspace, user and optional thread into the session. |
| Runtime | `server/utils/agents/index.js` | Provider and model selection, workspace and thread history, and attachment of agent tools and session transport. |
| Retrieval | `server/utils/agents/aibitat/plugins/context-search/index.js` | The callable context-search plugin and its retrieval helpers. |
| Flows | `server/utils/agentFlows/index.js` and `server/utils/agentFlows/executor.js` | Flows exposed as agent tools, ordered step execution and the flow-local variable map. |
| Coverage | `server/__tests__/models/workspace.test.js` and `server/__tests__/utils/agentFlows/executor.test.js` | Workspace model behavior and execution of a flow's steps. |
