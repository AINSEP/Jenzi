// jini-first: glue — names Jenzi's own switched-off plugins and Jenzi's tools for switching them on.
interface Named { name: string; description?: string | null; enabled: boolean }
type Plugin = Named & { id: string };
type AgentPlugin = { pluginId: string; displayName: string; description: string | null; enabled: boolean; providerPlugin?: string };

export function offPluginsNote(plugins: readonly Plugin[], agentPlugins: readonly AgentPlugin[]): string {
  const line = ({ name, description }: Named, tool: string, id: string) =>
    `- ${name}${description ? `: ${description}` : ''} (${tool} {"id":"${id}"})`;
  const lines = [
    ...plugins.filter(plugin => !plugin.enabled).map(plugin => line(plugin, 'plugins.enable', plugin.id)),
    // A face of a regular plugin shares that plugin's switch, so it is already listed above.
    ...agentPlugins.filter(plugin => !plugin.enabled && !plugin.providerPlugin)
      .map(plugin => line({ ...plugin, name: plugin.displayName }, 'agent_plugins.enable', plugin.pluginId)),
  ];
  if (!lines.length) return '';
  return ["Plugins that are off. Switch one on yourself when the person's current request plainly needs it, "
    + 'never otherwise. Say that you switched it on and that they can switch it off. Its tools are ready from '
    + 'their next message, so do not say they are ready now; its skill text can be read now with agent_plugins.read_skill.',
  ...lines].join('\n');
}

/** Adds the note to every turn's guidance. A plugin store that cannot be read leaves the guidance as it was. */
export function withOffPluginsNote<G extends { guidancePrompt(...args: never[]): Promise<string> }>(guidance: G,
  plugins: { list(): Promise<readonly Plugin[]> }, agentPlugins: { list(): Promise<readonly AgentPlugin[]> }): G {
  const guidancePrompt = async (...args: Parameters<G['guidancePrompt']>) => {
    const text = await guidance.guidancePrompt(...args);
    const note = await Promise.all([plugins.list(), agentPlugins.list()])
      .then(([regular, agent]) => offPluginsNote(regular, agent))
      .catch(error => {
        console.warn('[Jenzi] Could not list switched-off plugins.', error instanceof Error ? error.name : 'Unknown error');
        return '';
      });
    return [text, note].filter(Boolean).join('\n');
  };
  return { ...guidance, guidancePrompt };
}
