import type { BeingBuiltCopy } from '../../shared/BeingBuiltPage';

/**
 * What the Add-ons pages will hold. Neither is built yet, so the pages describe it. Plugins are
 * the reviewed agent skill packages; Jenzi's AI already reads software-engineering and ui-ux-design.
 */
export const pluginsCopy: BeingBuiltCopy = {
  title: 'Plugins',
  summary: 'Skill packs Jenzi’s AI can use while it builds. Turn each one on or off for each app.',
  parts: [
    { name: 'Software engineering', icon: 'code-s-slash-line', detail: 'Architecture, debugging, testing and code review.' },
    { name: 'React', icon: 'reactjs-line', detail: 'Components, state and routing for web apps.' },
    { name: 'Expo and React Native', icon: 'smartphone-line', detail: 'Phone apps, native modules and Expo Router.' },
    { name: 'Database', icon: 'database-2-line', detail: 'Schemas, migrations and queries for the app’s data.' },
    { name: 'Operations', icon: 'server-line', detail: 'Deploys, logs and keeping a live app healthy.' },
    { name: 'AI engineering', icon: 'brain-line', detail: 'Adding AI features to an app: prompts, tools and evaluation.' },
    { name: 'Design taste', icon: 'brush-3-line', detail: 'Choosing type, colour and spacing that look deliberate.' },
    { name: 'UI and UX design', icon: 'layout-masonry-line', detail: 'Screen layout, accessibility and interaction patterns.' },
  ],
};

export const integrationsCopy: BeingBuiltCopy = {
  title: 'Integrations',
  summary: 'Connect Jenzi’s AI to outside tools and choose which models it runs on.',
  parts: [
    { name: 'MCP connections', icon: 'plug-2-line', detail: 'Tools from MCP servers, such as a browser, a database or a design file, offered to the AI.' },
    { name: 'Model providers', icon: 'cpu-line', detail: 'Which AI model each agent uses, with the provider’s key kept in Secrets.' },
  ],
};
