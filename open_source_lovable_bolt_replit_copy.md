# Open-source / Low-cost Tooling Map for Copying Lovable, Bolt, and Replit

**Date:** 2026-07-06  
**Goal:** A skimmable parts catalog for building an open-source or low-cost version of Lovable/Bolt/Replit-style AI app builders.  
**Scope:** Mostly open-source tools, with a few useful low-cost/commercial services clearly labeled.

---

## 0. Fast thesis

A lot of the visible product can be open-sourced:

- AI chat shell
- file tree
- code editor
- terminal
- app preview
- Git sync
- templates
- Supabase-style backend
- auth
- database
- storage
- deployment
- workflow automation
- visual builder pieces
- observability
- billing infrastructure
- self-hosting dashboard

The hard/expensive parts are:

- high-quality model inference
- reliable agent loops
- secure sandboxing
- hosted compute
- browser preview infrastructure
- deployment reliability
- prompt/context engineering
- design taste
- nontechnical UX polish
- support/compliance/security

---

## 1. What you are trying to copy

### Lovable-like product

**Core feeling:** “I describe a SaaS/web app; it builds a polished product with frontend, backend, auth, database, payments, and deploy.”

Needed parts:

- AI app generator
- React/Next/Vite frontend generation
- design system/templates
- backend generation
- Supabase/Appwrite/PocketBase integration
- auth setup
- database schema/migrations
- payments integration
- deployment
- visual edits
- GitHub sync
- error repair loop
- rollback/version history

### Bolt-like product

**Core feeling:** “AI controls a browser-based full-stack JS dev environment.”

Needed parts:

- chat-to-code agent
- browser IDE
- file system abstraction
- npm/package install
- terminal
- dev server
- live preview
- sandbox/container/WebContainer-like runtime
- GitHub sync
- deploy button
- model-provider choice

### Replit-like product

**Core feeling:** “Cloud IDE + agent + hosting + database + deployments + team workspace.”

Needed parts:

- multi-language workspace
- cloud dev environments
- terminal/shell
- package/dependency management
- app previews
- deployment/hosting
- database/storage
- secrets/env vars
- collaboration
- agent task system
- Git integration
- templates
- education/community layer

---

## 2. Highest-priority existing projects

| Tool | Type | Open-source status | Replaces / Helps copy | Notes |
|---|---|---:|---|---|
| **bolt.diy** | AI web app builder | Open-source | Bolt-like prompt → full-stack app workflow | Official open-source version of Bolt; BYO model/provider. |
| **open-lovable** | AI React app generator / website cloner | Open-source example app | Lovable-like app generation, website cloning | Good proof of concept, not a full Lovable replacement. |
| **OpenHands** | Software engineering agent platform | Open-source | Replit/Bolt agent loop | Strong for code editing, command line, browser, sandboxed execution. |
| **Aider** | Terminal AI pair programmer | Open-source | Repo editing, Git-aware coding agent | Great for local/dev power users. |
| **Cline** | IDE/CLI coding agent | Open-source | Autonomous coding agent inside IDE/terminal | Good for embedding agent workflows into dev environments. |
| **Roo Code** | VS Code coding agent | Open-source | Multi-mode coding agent | Code/architect/ask/debug style workflows. |
| **OpenCode** | Terminal/desktop AI coding agent | Open-source | CLI/terminal AI coding workflow | Useful reference for developer UX. |
| **Continue** | IDE/CLI coding assistant | Open-source but repo marked read-only after Cursor acquisition | Bring-your-own-model code assistant | Still useful as reference, but maintenance status matters. |
| **E2B** | Secure sandboxes for AI-generated code | Open-source + cloud | Code execution sandbox | Very relevant for Replit/Bolt-like safe execution. |
| **Daytona** | Secure AI code execution / dev environments | Open-source + cloud | Sandboxes, agent workflows, CDE runtime | Useful for Replit-like infra. |
| **Coder** | Self-hosted cloud dev environments | Open-source core + enterprise | Replit/Codespaces-like workspaces | Strong enterprise/self-hosting angle. |
| **code-server** | VS Code in browser | Open-source | Browser IDE | Good basic browser IDE component. |
| **Eclipse Theia** | Cloud/desktop IDE framework | Open-source | Full custom IDE shell | Better if building your own branded IDE. |
| **Supabase** | Open-source Postgres backend platform | Open-source + cloud | Lovable backend/auth/db/storage | Best default BaaS for AI app builders. |
| **Appwrite** | Backend platform | Open-source + cloud | Auth/db/storage/functions | Firebase-like alternative. |
| **PocketBase** | Single-binary backend | Open-source | Local-first/simple backend | Great for desktop/local app builders. |
| **Coolify** | Self-hosted PaaS | Open-source | Deploy button / Vercel/Heroku alternative | Very useful for open-source hosted deployment. |
| **Dokploy** | Self-hosted PaaS | Open-source | Deploy app/db on your own infra | Simpler PaaS alternative. |
| **Webstudio** | Visual website builder | Open-source | Webflow-like visual editing | Good for visual design layer. |
| **GrapesJS** | Web builder framework | Open-source | Embeddable visual editor | Good for landing/email/site builders. |
| **Appsmith / ToolJet / Budibase** | Internal tool builders | Open-source/core open-source | Retool-like internal apps | Useful references for admin dashboards and data apps. |
| **n8n** | Workflow automation | Source-available/fair-code | Zapier-like automations, AI workflows | Useful for agent/workflow layer. |
| **PostHog** | Product analytics | Open-source + cloud | Analytics/session replay/feature flags | Useful for hosted product stack. |

---

## 3. AI builder shell / prompt-to-app tools

### Directly relevant

- **bolt.diy**
  - Role: open-source Bolt.new-like builder.
  - Use for: prompt → app, browser coding UI, model provider abstraction.
  - Good for: cloning Bolt’s core experience.
  - Watch out: production reliability, security, hosting, and UX still need work.

- **open-lovable**
  - Role: AI React app generator / website recreation app.
  - Use for: Lovable-like prompt-to-React workflow, website cloning UX.
  - Good for: proof that open-source Lovable-style generation is feasible.
  - Watch out: example app, not full Lovable cloud/platform replacement.

- **Vercel v0**
  - Role: proprietary/hosted UI generation reference.
  - Use for: inspiration for prompt → React/shadcn UI.
  - Open-source? No, but output/code patterns are useful to study.

- **OpenUI**
  - Role: open-source UI generation experiments.
  - Use for: generating/editing HTML/Tailwind UI from prompts.

- **GPT Engineer / gpt-engineer-style projects**
  - Role: older prompt-to-code scaffolding pattern.
  - Use for: planner → file generation → clarification workflow ideas.

### What these tools usually need around them

- template registry
- model router
- project memory
- code sandbox
- file edit engine
- dependency install
- test/typecheck repair loop
- preview server
- deployment adapter
- auth/database/payment adapters
- visual editor or DOM selection layer

---

## 4. Coding agents / repo-editing agents

### General-purpose software agents

- **OpenHands**
  - Best for: autonomous software engineering agents.
  - Features to study: command line, browser, code editing, sandboxing, agent UI.

- **Aider**
  - Best for: local terminal pair-programming.
  - Features to study: Git-aware changes, automatic commits, repo map, diff workflow.

- **Cline**
  - Best for: IDE/CLI autonomous coding.
  - Features to study: plan/act loop, tool use, MCP tools, lifecycle hooks.

- **Roo Code**
  - Best for: multi-mode agent UX.
  - Features to study: Code/Architect/Ask/Debug/custom modes.

- **OpenCode**
  - Best for: terminal-first coding agent UX.
  - Features to study: TUI, provider support, local/desktop agent workflow.

- **Continue**
  - Best for: IDE AI assistant architecture reference.
  - Features to study: model/context configurability, VS Code/JetBrains UX.
  - Note: repo maintenance status should be checked before building on it.

- **SWE-agent / SWE-agent-style frameworks**
  - Best for: benchmark-style agent repair loops.
  - Features to study: issue → patch → test loop.

### Product features to copy from agent tools

- task planning
- repo map
- dependency graph awareness
- file search
- edit proposals
- diff review
- run command
- run test
- browser preview
- automatic repair
- save checkpoints
- rollback
- ask-clarifying-question mode
- “architect mode” vs “implementation mode”
- cost/token meter
- model/provider switcher

---

## 5. Model provider / LLM gateway layer

### Open-source / low-cost components

- **Vercel AI SDK**
  - TypeScript AI app toolkit.
  - Good for: streaming chat, tool calling, provider abstraction, React/Next apps.

- **LiteLLM**
  - Open-source LLM gateway/proxy.
  - Good for: unified API across OpenAI, Anthropic, Gemini, Bedrock, Azure, local models, etc.
  - Useful features: spend tracking, budgets, logs, routing.

- **Ollama**
  - Local model runner.
  - Good for: BYO local model, offline mode, demos, privacy-sensitive users.

- **vLLM**
  - High-throughput inference server.
  - Good for: self-hosting open-weight coding models if you have GPUs.

- **LM Studio**
  - Local model app/server.
  - Open-source? Mostly proprietary app; useful low-cost/local reference.

- **LocalAI**
  - Local OpenAI-compatible server.
  - Good for: self-hosted local model API.

- **OpenRouter**
  - Commercial model router.
  - Open-source? No.
  - Good for: low-friction access to many models while building MVP.

### Coding model candidates to test

- Claude Sonnet/Opus family — proprietary, strong coding.
- GPT-4.1/5-class models — proprietary, strong coding.
- Gemini Pro/Flash family — proprietary, strong context/cost balance.
- DeepSeek Coder / DeepSeek models — useful low-cost/open-weight ecosystem.
- Qwen Coder models — strong open-weight coding family.
- Codestral/Mistral coding models — useful open/hosted option.
- StarCoder / Code Llama derivatives — older but useful reference.

### Product features to build

- model router
- model fallback
- per-project model setting
- cost cap per user/project
- prompt caching
- context compression
- tool call logs
- replayable traces
- admin spend dashboard
- API-key vault

---

## 6. Agent orchestration frameworks

- **LangGraph**
  - Role: stateful/long-running agent workflow framework.
  - Good for: planner/executor/reviewer loops, durable agent state, complex graphs.

- **Mastra**
  - Role: TypeScript agent framework.
  - Good for: TS-native agents, workflows, memory, observability.

- **CrewAI**
  - Role: multi-agent workflow framework.
  - Good for: specialist-agent patterns.

- **AutoGen**
  - Role: multi-agent conversations/research framework.
  - Good for: reference architecture, but check current maintenance.

- **OpenAI Agents SDK**
  - Role: proprietary-provider-oriented agent SDK.
  - Open-source? SDK yes, ecosystem tied to OpenAI.
  - Good for: tool calling patterns.

- **Semantic Kernel**
  - Role: Microsoft agent/orchestration framework.
  - Good for: enterprise workflows, planners, plugins.

- **Haystack**
  - Role: open-source AI pipeline/RAG framework.
  - Good for: document/RAG features.

- **LlamaIndex**
  - Role: RAG/data-agent framework.
  - Good for: project documentation, repo embeddings, data connectors.

### Agent architecture pieces

- planner
- file editor
- command runner
- browser tester
- code reviewer
- security reviewer
- deployment agent
- database/schema agent
- UX/design agent
- product spec memory
- project-specific rules file
- AGENTS.md / rules.md support

---

## 7. MCP / tool integration layer

- **Model Context Protocol (MCP)**
  - Role: standard way to connect AI apps to tools/data sources.
  - Use for: databases, GitHub, file system, browser, Stripe, Slack, Notion, Linear, etc.

- **MCP reference servers**
  - Role: examples and community-built servers.
  - Use for: quick integrations.

- **Playwright MCP**
  - Role: browser automation as MCP server.
  - Use for: AI browsing/testing without needing a custom browser tool layer.

- **GitHub MCP server**
  - Role: repo/issues/PR integration.
  - Use for: GitHub-native app builder workflows.

- **Postgres/Supabase MCP servers**
  - Role: DB/schema/query access.
  - Use for: database-aware AI editing.

### Tools your builder should expose

- read/write files
- search repo
- install package
- run command
- run tests
- open browser preview
- inspect DOM/accessibility tree
- create migration
- query database
- deploy app
- rollback deployment
- create Git commit
- open PR
- read logs
- read error traces

---

## 8. Browser automation / web context / website cloning

- **Firecrawl**
  - Role: web scraping/crawling to Markdown/structured data.
  - Use for: open-lovable-style website cloning, competitor research, docs ingestion.

- **Playwright**
  - Role: browser testing and automation.
  - Use for: app preview testing, screenshot capture, E2E tests, browser agent actions.

- **Playwright MCP**
  - Role: MCP server for browser automation.
  - Use for: LLM-controlled browsing/testing.

- **Stagehand**
  - Role: browser automation framework using natural language + code.
  - Use for: browser agents, scraping, form filling, web workflows.

- **browser-use**
  - Role: open-source AI browser agent framework.
  - Use for: agents operating websites.

- **Agent Browser / Vercel agent-browser**
  - Role: browser automation CLI for agents.
  - Use for: experiments with browser-controllable agents.

- **Browserbase**
  - Role: hosted browsers for agents.
  - Open-source? No / partially open-source adjacent tools.
  - Use for: low-cost hosted browser infra while prototyping.

### Needed features for Lovable/Bolt clones

- import URL
- crawl site
- extract screenshots
- extract design tokens
- extract sitemap/routes
- extract copy/content
- generate component tree
- generate React/Tailwind code
- run visual diff
- run Playwright smoke test

---

## 9. Browser IDE / editor components

### Embeddable editor layer

- **Monaco Editor**
  - Role: VS Code editor component.
  - Use for: code editor inside app builder.

- **xterm.js**
  - Role: terminal emulator in browser.
  - Use for: shell/terminal panel.

- **Sandpack**
  - Role: in-browser code editor + preview for React examples.
  - Use for: lightweight JS/React sandboxes.

- **StackBlitz WebContainers**
  - Role: run Node.js in browser.
  - Open-source? Not fully open-source/core platform is commercial-ish.
  - Use for: reference/inspiration for Bolt-like instant browser runtime.

### Full IDE/workspace layer

- **code-server**
  - Role: VS Code in browser.
  - Use for: fast Replit-like IDE MVP.

- **Eclipse Theia**
  - Role: open-source cloud/desktop IDE framework.
  - Use for: custom branded IDE.

- **Coder**
  - Role: self-hosted cloud development environments.
  - Use for: Replit/Codespaces-like managed workspaces.

- **Gitpod Classic**
  - Role: cloud dev environment platform.
  - Use for: workspace architecture reference.

- **DevPod**
  - Role: open-source Codespaces-like dev environments.
  - Use for: provider-agnostic devcontainer workflow.

- **Daytona**
  - Role: dev environment manager / secure agent runtime.
  - Use for: Replit-like dev env provisioning.

### UI panels to build

- chat panel
- file tree
- code editor
- terminal
- preview browser
- console/logs
- issues/errors
- database browser
- deployment panel
- environment variables
- Git changes/diff
- agent plan/tasks
- cost/tokens

---

## 10. Sandboxing / secure code execution

### Open-source / relevant tools

- **E2B**
  - Secure sandboxes for AI-generated code.
  - Good for: running untrusted generated apps, tests, code interpreter.

- **Daytona**
  - Secure, isolated computers for AI-generated code and agent workflows.
  - Good for: Replit-like workspace/runtime.

- **Docker**
  - Basic container isolation.
  - Good for: dev sandboxes, previews, app builds.

- **Firecracker**
  - MicroVMs.
  - Good for: stronger isolation; operationally harder.

- **gVisor**
  - Container sandboxing.
  - Good for: better isolation than standard Docker.

- **Kata Containers**
  - Lightweight VM isolation for containers.
  - Good for: secure multi-tenant runtime.

- **Kubernetes**
  - Orchestration layer.
  - Good for: multi-user hosted platform at scale.

- **Nomad**
  - Lightweight scheduler.
  - Good for: simpler orchestration than Kubernetes in some setups.

### Sandbox features needed

- per-user/project isolation
- ephemeral environments
- persistent volumes when needed
- network egress controls
- CPU/RAM/time limits
- package install cache
- build cache
- logs
- preview URL routing
- secrets injection
- kill/restart environment
- abuse detection
- file snapshot/checkpoint

---

## 11. Frontend generation stack

### Core frameworks

- **React**
- **Next.js**
- **Vite**
- **Remix / React Router framework**
- **SvelteKit**
- **Vue / Nuxt**
- **Astro**

### UI/design systems

- **shadcn/ui**
- **Radix UI**
- **Tailwind CSS**
- **Mantine**
- **MUI**
- **Chakra UI**
- **DaisyUI**
- **Tremor**
- **Ant Design**
- **Base UI**
- **Ark UI**

### App template categories to ship

- SaaS dashboard
- marketplace
- CRM
- admin panel
- customer portal
- booking app
- e-commerce
- event marketplace
- social app
- AI chat app
- AI agent dashboard
- analytics dashboard
- landing page
- waitlist
- blog/docs site
- internal tool
- workflow automation dashboard
- form builder
- directory/search marketplace

### Generated app standards

- TypeScript strict
- ESLint
- Prettier
- test scaffold
- component library
- routing convention
- environment variables
- database client
- auth guard
- error boundary
- loading states
- empty states
- responsive layouts
- accessibility checks

---

## 12. Visual editor / no-code builder layer

### Website/page builders

- **Webstudio**
  - Open-source Webflow-like visual builder.
  - Useful for: visual website editing, design canvas, CSS manipulation.

- **GrapesJS**
  - Open-source web builder framework.
  - Useful for: embedded drag-and-drop page/email builder.

- **Plasmic**
  - Visual builder for React/apps/websites.
  - Open-source status: repo/source available; verify visual editor licensing before depending on it.
  - Useful for: React component registration, marketing pages, app builder ideas.

- **TeleportHQ**
  - Visual/AI website builder with code export.
  - Open-source status: parts/tools/code generators; product is hosted/commercial.
  - Useful for: design-to-code reference.

- **Builder.io**
  - Commercial visual CMS/builder.
  - Open-source? SDKs/components, not the full product.
  - Useful for: visual CMS architecture reference.

### Internal tool / low-code builders

- **Appsmith**
  - Open-source low-code platform for internal apps/admin panels/dashboards.

- **ToolJet**
  - Open-source foundation for AI/internal tools/workflows/agents.

- **Budibase**
  - Open-source operations platform for apps, automations, agents.

- **NocoDB**
  - Open-source Airtable alternative.

- **ILLA Builder**
  - Open-source internal tool builder.

- **Directus**
  - Open-source data platform/headless CMS over SQL.

- **Strapi**
  - Open-source headless CMS.

- **Payload CMS**
  - Open-source Next/Node CMS/app framework.

### Visual editor features to copy

- canvas
- element selection
- inspector panel
- style controls
- responsive breakpoints
- component tree
- data binding
- form binding
- route/page manager
- theme tokens
- component registry
- AI edit selected component
- AI change style/theme
- export to code
- Git diff from visual edits

---

## 13. Backend/BaaS layer

### General BaaS

- **Supabase**
  - Postgres, auth, storage, realtime, edge functions, vector, APIs.
  - Best default for Lovable-like app generation.

- **Appwrite**
  - Auth, databases, storage, functions, messaging, realtime, hosting/sites.
  - Good Firebase-like open-source backend.

- **PocketBase**
  - Single binary: SQLite, auth, file storage, realtime, admin UI.
  - Great for local desktop / single-server apps.

- **Nhost**
  - Open-source Firebase alternative around Postgres/Hasura/auth/storage.

- **Parse Platform**
  - Mature open-source BaaS.

### API / data layer

- **Hasura**
  - GraphQL over Postgres/data sources.

- **PostgREST**
  - REST API directly over Postgres.

- **Prisma**
  - ORM/schema/migrations.

- **Drizzle**
  - TypeScript ORM.

- **Kysely**
  - Type-safe SQL query builder.

- **tRPC**
  - Type-safe API layer.

- **FastAPI**
  - Python API framework.

- **NestJS**
  - TypeScript backend framework.

- **Fastify**
  - Lightweight Node backend.

### Generated backend features

- auth users table/profile
- row-level security
- CRUD APIs
- file upload/storage
- background jobs
- webhooks
- email notifications
- roles/permissions
- admin dashboard
- audit logs
- rate limits
- seed data
- migration files
- OpenAPI spec

---

## 14. Auth / identity / permissions

### App-level auth

- **Supabase Auth**
- **Appwrite Auth**
- **Auth.js / NextAuth**
- **Lucia-style auth patterns**
- **Clerk** — commercial, useful low-friction reference
- **Firebase Auth** — commercial, useful reference

### Enterprise/self-hosted identity

- **Keycloak**
  - Open-source IAM: SSO, federation, strong auth, user management, fine-grained auth.

- **authentik**
  - Open-source IdP for modern SSO: SAML, OAuth2/OIDC, LDAP, RADIUS.

- **Ory Kratos**
  - API-first identity/user management.

- **Ory Hydra**
  - OAuth2/OIDC provider.

- **Ory Keto**
  - Permission/relationship-based access control.

- **Zitadel**
  - Open-source identity platform.

### Builder-specific auth features

- user accounts
- org/workspaces
- project permissions
- SSO/SAML/OIDC
- GitHub OAuth
- Google OAuth
- API keys
- service accounts
- secret vault
- audit logs
- role-based access control
- environment-level permissions

---

## 15. Database/storage layer

### Databases

- **Postgres**
  - Best default.
  - Extensions: PostGIS, pgvector, pg_trgm, RLS, full-text search.

- **SQLite**
  - Best for local-first/single-binary/desktop mode.

- **Turso/libSQL**
  - Distributed SQLite-style DB; low-cost hosted option.

- **MySQL / MariaDB**
  - Broad compatibility.

- **MongoDB**
  - Document DB; open-core/server-license issues to verify.

- **Redis / Valkey**
  - Cache, queue, sessions, rate limits.

- **ClickHouse**
  - Analytics/events/logging.

- **DuckDB**
  - Local analytics.

### Object storage

- **MinIO**
  - S3-compatible open-source object storage.

- **Supabase Storage**
- **Appwrite Storage**
- **SeaweedFS**
- **Garage**

### Search/vector

- **pgvector**
- **Meilisearch**
- **Typesense**
- **OpenSearch**
- **Qdrant**
- **Weaviate**
- **Milvus**

### Data features to generate

- schema
- migrations
- seed data
- RLS policies
- admin UI
- SQL editor
- API client
- CRUD pages
- vector search/RAG tables
- audit/event tables

---

## 16. Deployment / hosting / PaaS

### Self-hosted PaaS

- **Coolify**
  - Open-source/self-hosted alternative to Vercel/Heroku/Netlify/Railway.
  - Useful for: deploy button, apps/databases/services.

- **Dokploy**
  - Free/open-source self-hosted PaaS.
  - Useful for: app/db deployments on your own infrastructure.

- **Dokku**
  - Small Heroku-like PaaS.
  - Useful for: simple git-push deploy.

- **CapRover**
  - Self-hosted PaaS.
  - Useful for: simple Docker app deployment.

- **Easypanel**
  - Self-hosted server/app panel.

- **Railway / Render / Fly.io / Vercel / Netlify**
  - Open-source? No.
  - Useful low-cost hosted deployment targets.

### Serverless/functions

- **OpenFaaS**
  - Open-source serverless functions on Kubernetes.

- **Knative**
  - Kubernetes-native serverless.

- **Supabase Edge Functions**
  - Open-source adjacent/hosted option.

- **Deno Deploy / Cloudflare Workers / Vercel Functions**
  - Commercial hosted references.

### Reverse proxy / routing

- **Traefik**
- **Caddy**
- **Nginx**
- **Envoy**

### Deployment features needed

- one-click deploy
- custom domain
- SSL/TLS
- preview deployments
- build logs
- runtime logs
- rollback
- env var manager
- database provisioning
- storage provisioning
- queue/worker provisioning
- background jobs
- cron jobs
- health checks

---

## 17. Git, source control, CI/CD

### Git hosting

- **Gitea**
  - Lightweight self-hosted Git service: repos, issues, PRs, packages, CI/CD.

- **Forgejo**
  - Free/open-source self-hosted software forge; GitHub/GitLab alternative.

- **GitLab CE**
  - Large self-hosted Git/DevOps platform.

- **Gogs**
  - Lightweight Git service.

- **GitHub**
  - Proprietary but unavoidable integration target.

### CI/CD

- **GitHub Actions**
- **Gitea Actions**
- **Forgejo Actions**
- **Woodpecker CI**
- **Drone CI**
- **Jenkins**
- **Tekton**
- **Dagger**

### Builder-specific Git features

- GitHub import
- create repo
- commit generated app
- branch per prompt/edit
- PR for AI changes
- diff viewer
- rollback to commit
- generated commit messages
- protected main branch
- code owner/review rules

---

## 18. Workflow automation / integrations

- **n8n**
  - Workflow automation with AI capabilities and many integrations.
  - Use for: Zapier-like automations, agent tools, webhook flows.

- **Activepieces**
  - Open-source automation platform.

- **Windmill**
  - Open-source developer platform for scripts, workflows, internal apps.

- **Temporal**
  - Durable workflow engine.

- **Trigger.dev**
  - Background jobs/workflows for TypeScript apps.
  - Open-source/core open-source; check license.

- **Inngest**
  - Event-driven functions/workflows.

- **Node-RED**
  - Flow-based automation.

- **Apache Airflow**
  - Data/workflow orchestration.

### Integrations to support early

- GitHub
- Supabase
- Stripe
- Google OAuth
- Google Sheets
- Airtable
- Slack
- Discord
- Notion
- Linear
- Jira
- Gmail
- Google Calendar
- Postgres
- MySQL
- REST API
- GraphQL
- Webhooks
- S3/MinIO

---

## 19. Observability, analytics, QA

### Product analytics

- **PostHog**
  - Product analytics, session replay, feature flags, experiments, surveys, error tracking.

- **Matomo**
  - Open-source web analytics.

- **Plausible**
  - Open-source web analytics; check licensing/business model.

- **Umami**
  - Open-source web analytics.

### Error tracking / monitoring

- **Sentry self-hosted**
  - Error tracking/performance monitoring; self-host option.

- **GlitchTip**
  - Open-source Sentry-compatible error tracking.

- **OpenTelemetry**
  - Observability standard.

- **Prometheus**
  - Metrics.

- **Grafana**
  - Dashboards.

- **Loki**
  - Logs.

- **Jaeger**
  - Tracing.

### Feature flags / experiments

- **GrowthBook**
  - Open-source feature flags and experimentation.

- **Unleash**
  - Open-source feature flags.

### Generated app QA features

- lint
- typecheck
- unit tests
- Playwright E2E
- accessibility checks
- visual regression
- error boundary checks
- security scan
- dependency vulnerability scan
- build verification before deploy

---

## 20. Billing / payments / subscriptions

### Open-source billing infrastructure

- **Lago**
  - Open-source usage/subscription/hybrid billing.
  - Good for AI-native metered billing.

- **Kill Bill**
  - Open-source billing and payments platform.
  - Good for complex subscription/payment infrastructure.

- **Polar**
  - Open-source/developer-first monetization platform.
  - Good for developer tools, usage billing, digital products.

### Commercial payment rails

- **Stripe**
  - Best default payment provider.
  - Open-source? No.
  - Use for checkout/subscriptions/webhooks.

- **Paddle**
  - Merchant of record.
  - Open-source? No.

- **Lemon Squeezy**
  - Digital product payments/MoR.
  - Open-source? No.

### Builder features

- subscription plans
- usage metering
- model token billing
- seats/workspaces billing
- project quotas
- invoices
- webhooks
- customer portal
- entitlement checks

---

## 21. Email, notifications, scheduling

### Email

- **Listmonk**
  - Open-source newsletter/mailing list manager.

- **Postal**
  - Open-source mail server.

- **Mailpit / Mailhog**
  - Local email testing.

- **Resend / Postmark / SendGrid**
  - Commercial email APIs.

### Notifications

- **Novu**
  - Open-source notification infrastructure.

- **Apprise**
  - Notification library across many services.

### Scheduling/booking

- **Cal.diy / Cal.com ecosystem**
  - Open-source scheduling infrastructure/fork options.

---

## 22. Admin/data management

- **Directus**
  - Database admin + headless CMS.

- **Strapi**
  - Headless CMS.

- **Payload CMS**
  - TypeScript/Next-friendly CMS/app backend.

- **NocoDB**
  - Airtable-like interface over databases.

- **Baserow**
  - Open-source Airtable alternative.

- **Metabase**
  - BI/dashboarding.

- **Apache Superset**
  - BI/dashboarding.

- **Redash**
  - SQL dashboards.

### Why this matters

For a Lovable/Jenzi/Tovu-like platform, generated apps need an admin panel by default.

Useful default admin features:

- users
- roles
- database records
- file uploads
- app settings
- payments
- audit logs
- email templates
- feature flags
- analytics

---

## 23. Desktop/local-first packaging

Useful if building “Tovu desktop + local server binary.”

- **Tauri**
  - Desktop app shell, Rust backend, web frontend.

- **Electron**
  - Desktop app shell, Node/Chromium.

- **Neutralinojs**
  - Lightweight desktop app framework.

- **Wails**
  - Go + web frontend desktop apps.

- **Bun**
  - JS runtime/bundler; useful for local server.

- **Node.js**
  - Default JS runtime.

- **Go**
  - Great for single-binary local server.

- **Rust**
  - Great for secure/fast binaries.

- **SQLite / libSQL / PocketBase**
  - Local database options.

- **Ollama / LM Studio**
  - Local AI provider options.

### Local-first app features

- start local server on localhost
- embedded SQLite/PocketBase
- local file storage
- local model option
- Git export
- Docker deploy later
- cloud sync optional
- plugin system

---

## 24. Security and governance

### Security tools

- **Semgrep**
  - Static analysis.

- **Trivy**
  - Container/dependency vulnerability scanner.

- **OSV-Scanner**
  - Open-source vulnerability scanning.

- **Gitleaks**
  - Secret scanning.

- **Snyk**
  - Commercial/free tiers.

- **Dependency-Track**
  - SBOM/dependency risk management.

- **Open Policy Agent / OPA**
  - Policy engine.

- **Cerbos**
  - Authorization policies.

### Governance features needed

- audit logs
- project permissions
- SSO/SAML
- SCIM
- secret scanning
- prompt/tool-call logs
- approved MCP tools
- model allowlist
- deployment approvals
- human-in-the-loop review
- rate limits
- network egress policy
- sandbox isolation
- data retention controls

---

## 25. “Build your clone” stack recipes

### A. Minimal open-source Lovable clone

- **AI UI:** open-lovable or custom Next.js chat
- **AI SDK:** Vercel AI SDK
- **Model routing:** LiteLLM or OpenRouter first, then LiteLLM
- **Frontend output:** React + Vite/Next + shadcn/ui + Tailwind
- **Backend:** Supabase or PocketBase
- **Web import:** Firecrawl
- **Preview:** Vite dev server in Docker/E2B
- **Deployment:** Coolify/Dokploy/Vercel adapter
- **Git:** GitHub integration, later Gitea/Forgejo
- **Observability:** Sentry + PostHog

### B. Minimal open-source Bolt clone

- **Base:** bolt.diy
- **Editor:** Monaco/code-server/Theia
- **Terminal:** xterm.js
- **Runtime:** Docker/E2B/Daytona
- **Frontend dev:** Vite
- **Package manager:** pnpm/npm/Bun
- **Preview router:** Traefik/Caddy
- **Git sync:** GitHub/Gitea
- **Deploy:** Coolify/Dokploy
- **Model routing:** Vercel AI SDK + LiteLLM

### C. Minimal open-source Replit clone

- **Cloud dev env:** Coder or Daytona or DevPod
- **IDE:** code-server or Theia
- **Terminal:** xterm.js
- **Sandbox:** Docker/Kubernetes/E2B/Daytona
- **Hosting:** Coolify/Dokploy/Kubernetes
- **Database:** Postgres/Supabase/PocketBase
- **Secrets:** Vault/Doppler-like alternative or platform-native secret store
- **Git:** Gitea/Forgejo/GitHub
- **Agent:** OpenHands/Cline/Aider/OpenCode
- **Analytics/logs:** PostHog/Sentry/Grafana/Loki

### D. Tovu/Jenzi-style open-source app OS

- **Core:** TypeScript app platform
- **App shell:** Next.js/Vite React
- **UI:** shadcn/ui + Tailwind + Radix
- **Backend adapters:** SQLite/PocketBase/Supabase/Postgres
- **Plugin system:** npm packages + manifest + permissions
- **AI agent:** Cline/OpenHands/Aider-inspired agent loop
- **MCP:** first-class tool/plugin integration
- **Deploy:** local binary + Docker + Coolify + hosted cloud
- **Admin:** generated admin panel per app
- **Templates:** SaaS, marketplace, CRM, internal tools, marketing ops
- **Commercial wedge:** hosted deploys, managed AI, premium plugins, enterprise governance

---

## 26. What is easiest to open-source

- templates
- UI components
- app scaffolding
- code generator prompts
- project specs
- Git sync
- frontend preview
- Supabase/Appwrite/PocketBase adapters
- Stripe templates
- deployment adapters
- MCP servers
- visual builder shell
- admin dashboards
- local desktop app
- plugin SDK

---

## 27. What is hardest to open-source well

- secure multi-tenant sandboxes
- browser-native Node runtime like WebContainers
- fast hosted previews at scale
- reliable natural-language app editing
- visual editor that cleanly maps to code
- AI repair loop that does not spiral
- database/RLS correctness
- auth/security defaults
- clean nontechnical UX
- deployment support/debugging
- enterprise trust/compliance

---

## 28. Recommended MVP order

### Phase 1 — Open-source local builder

- Start with **bolt.diy** or **open-lovable** as reference.
- Generate React/Vite/shadcn apps.
- Use BYO API keys.
- Use Supabase/PocketBase backend templates.
- Run locally via Docker or Node.
- Export to GitHub.

### Phase 2 — Real app platform

- Add templates for SaaS/admin/marketplace/CRM.
- Add schema/migration generation.
- Add auth/payment/storage modules.
- Add test/typecheck/repair loop.
- Add deployment adapters.
- Add rollback/checkpoints.

### Phase 3 — Hosted version

- Managed sandboxes.
- Managed previews.
- Managed database/auth/storage.
- Managed deployments.
- Model billing/quotas.
- Team workspaces.
- Logging and observability.

### Phase 4 — Enterprise / serious production

- SSO/SAML/SCIM.
- Audit logs.
- Approval gates.
- Private model gateways.
- Self-hosted enterprise edition.
- Policy controls.
- Security scans.
- Compliance docs.

---

## 29. Suggested first repo structure

```txt
open-app-builder/
  apps/
    web/                 # main builder UI
    desktop/             # optional Tauri/Electron shell
    sandbox-runner/      # worker that runs generated apps
  packages/
    agent-core/          # planner, editor, tool calls
    model-gateway/       # LiteLLM/Vercel AI SDK abstraction
    codegen/             # templates/prompts/file generation
    templates/           # app templates
    ui/                  # shared design system
    plugins-sdk/         # plugin API
    deploy-adapters/     # coolify/vercel/fly/docker adapters
    backend-adapters/    # supabase/pocketbase/appwrite/postgres
    mcp-servers/         # first-party tool servers
  infra/
    docker/
    compose/
    k8s/
  examples/
    saas-dashboard/
    marketplace/
    crm/
    marketing-dashboard/
  docs/
    architecture.md
    security.md
    plugin-authoring.md
    deployment.md
```

---

## 30. Source links / references

### Direct Lovable/Bolt/Replit clone references

- bolt.diy — https://github.com/stackblitz-labs/bolt.diy
- open-lovable — https://github.com/firecrawl/open-lovable
- Firecrawl — https://github.com/firecrawl/firecrawl
- OpenHands — https://github.com/OpenHands/openhands
- Aider — https://github.com/aider-ai/aider
- Cline — https://github.com/cline/cline
- Roo Code — https://github.com/RooCodeInc/Roo-Code
- OpenCode — https://opencode.ai/
- Continue — https://github.com/continuedev/continue

### IDE/dev environment/sandbox

- code-server — https://github.com/coder/code-server
- Eclipse Theia — https://github.com/eclipse-theia/theia
- Coder — https://github.com/coder/coder
- E2B — https://github.com/e2b-dev/e2b
- Daytona — https://github.com/daytonaio/daytona
- DevPod — https://github.com/loft-sh/devpod
- Gitpod Classic — https://github.com/gitpod-io/gitpod
- xterm.js — https://github.com/xtermjs/xterm.js
- Monaco Editor — https://github.com/microsoft/monaco-editor
- StackBlitz WebContainers — https://webcontainers.io/

### Backend/BaaS/auth/deploy

- Supabase — https://github.com/supabase/supabase
- Appwrite — https://github.com/appwrite/appwrite
- PocketBase — https://github.com/pocketbase/pocketbase
- Keycloak — https://github.com/keycloak/keycloak
- Authentik — https://github.com/goauthentik/authentik
- Ory Kratos — https://github.com/ory/kratos
- Coolify — https://github.com/coollabsio/coolify
- Dokploy — https://github.com/Dokploy/dokploy
- OpenFaaS — https://github.com/openfaas/faas
- Gitea — https://github.com/go-gitea/gitea
- Forgejo — https://forgejo.org/

### Visual builders/internal tools

- Webstudio — https://github.com/webstudio-is/webstudio
- GrapesJS — https://github.com/GrapesJS/grapesjs
- Plasmic — https://github.com/plasmicapp/plasmic
- Appsmith — https://github.com/appsmithorg/appsmith
- ToolJet — https://github.com/ToolJet/ToolJet
- Budibase — https://github.com/Budibase/budibase
- NocoDB — https://github.com/nocodb/nocodb

### AI/orchestration/browser agents

- Vercel AI SDK — https://github.com/vercel/ai
- LiteLLM — https://github.com/BerriAI/litellm
- Ollama — https://github.com/ollama/ollama
- vLLM — https://github.com/vllm-project/vllm
- LangGraph — https://github.com/langchain-ai/langgraph
- Mastra — https://github.com/mastra-ai/mastra
- MCP — https://github.com/modelcontextprotocol
- MCP servers — https://github.com/modelcontextprotocol/servers
- Playwright — https://github.com/microsoft/playwright
- Playwright MCP — https://github.com/microsoft/playwright-mcp
- Stagehand — https://github.com/browserbase/stagehand
- browser-use — https://github.com/browser-use/browser-use

### Product ops / analytics / billing

- n8n — https://github.com/n8n-io/n8n
- PostHog — https://github.com/posthog/posthog
- Sentry self-hosted — https://github.com/getsentry/self-hosted
- GrowthBook — https://github.com/growthbook/growthbook
- Lago — https://github.com/getlago/lago
- Kill Bill — https://github.com/killbill/killbill
- Polar — https://github.com/polarsource/polar
