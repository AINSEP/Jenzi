# Agent and workflow orchestration

Source revision `7a81fbaba7b3b04d614dffb52c76acd551216add`

Paths are relative to the reference source tree at this revision.

| Area | Source | What to look for |
| --- | --- | --- |
| Graph editor | `web/app/components/workflow/index.tsx` | Node and edge editing, local canvas state and draft synchronization. |
| Definition and versions | `api/models/workflow.py` and `api/services/workflow_service.py` | Graph and environment variable definitions, editable drafts, and validated version creation. |
| Node construction | `api/core/workflow/node_factory.py` | Node type and version resolution, compatibility mapping and runtime dependency binding. |
| Graph execution | `api/core/workflow/workflow_entry.py` | Runtime state and command channel, execution layers, nested loop and iteration handlers, and the engine event stream. |
| Agent orchestration | `api/core/workflow/nodes/agent/agent_node.py` and `api/core/workflow/nodes/agent_v2/agent_node.py` | Strategy invocation and event translation in the earlier node, with configuration snapshots and session scoping in the newer node. |
| Run feedback | `web/app/components/workflow/hooks/use-workflow-run-event/use-workflow-run-event.ts` | Dispatch of streamed run, node and agent events to the editor. |
| Pause and resume | `api/tests/e2e_tests/contracts/core/workflow/graph_engine/test_parallel_human_input_join_resume.py` | Runtime state restoration and the join after parallel human input. |
