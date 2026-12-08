import { BeingBuiltPage } from '../../shared/BeingBuiltPage';
import { integrationsCopy } from './copy';

/** Add-ons: Jenzi-wide pages behind the sidebar's "Soon" rows. Not built yet, so they say what will be here. */
export function IntegrationsPage() {
  return <BeingBuiltPage kicker="Add-ons" copy={integrationsCopy}
    note="Until this page works, Jenzi’s AI runs on the local agents listed in Settings, with its own built-in tools." />;
}
