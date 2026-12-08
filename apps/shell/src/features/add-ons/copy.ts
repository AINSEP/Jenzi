import type { BeingBuiltCopy } from '../../shared/BeingBuiltPage';

export const integrationsCopy: BeingBuiltCopy = {
  title: 'Integrations',
  summary: 'Connect Jenzi’s AI to outside tools and choose which models it runs on.',
  parts: [
    { name: 'MCP connections', icon: 'plug-2-line', detail: 'Tools from MCP servers, such as a browser, a database or a design file, offered to the AI.' },
    { name: 'Model providers', icon: 'cpu-line', detail: 'Which AI model each agent uses, with the provider’s key kept in Secrets.' },
  ],
};
