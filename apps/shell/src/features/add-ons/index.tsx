import { BeingBuiltPage } from '../../shared/BeingBuiltPage';
import { integrationsCopy, pluginsCopy } from './copy';

/** Add-ons: Jenzi-wide pages behind the sidebar's "Soon" rows. Not built yet, so they say what will be here. */
export function PluginsPage() {
  return <BeingBuiltPage kicker="Add-ons" copy={pluginsCopy}
    note="Until this page works, Jenzi’s AI uses its built-in software engineering and design skills for every app." />;
}

export function IntegrationsPage() {
  return <BeingBuiltPage kicker="Add-ons" copy={integrationsCopy}
    note="Until this page works, Jenzi’s AI runs on the local agents listed in Settings, with its own built-in tools." />;
}
