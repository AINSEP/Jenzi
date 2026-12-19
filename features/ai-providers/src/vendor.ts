import { DEFAULT_PROVIDER_PRESETS, VENDOR_API_BASE_URLS } from '@jini-ai/integrations/media-providers/catalog';
import type { ProviderPreset } from '@jini-ai/core/contracts/execution';

const origins: Readonly<Record<string, string>> = VENDOR_API_BASE_URLS;

// Gateways need their own catalog URL. Protocol presets may use a separate display id.
export const presets: readonly ProviderPreset[] = DEFAULT_PROVIDER_PRESETS
  .filter(preset => {
    if (preset.custom || preset.requiresApiKey === false || !preset.baseUrl.startsWith('https://')) return false;
    const vendor = Object.hasOwn(origins, preset.id) ? preset.id : preset.kind === 'protocol' ? preset.protocol : undefined;
    return vendor !== undefined && Object.hasOwn(origins, vendor) && preset.baseUrl === origins[vendor];
  })
  .map(preset => ({ ...preset, fixedOrigin: true }));

export function fixedProviderPreset(protocol: unknown, providerId: unknown, baseUrl: unknown) {
  return presets.find(preset => preset.protocol === protocol && preset.id === providerId && preset.baseUrl === baseUrl);
}

export function endpoint(protocol: unknown, providerId: unknown, baseUrl: unknown) {
  return fixedProviderPreset(protocol, providerId, baseUrl)?.baseUrl;
}

// ProviderPreset carries no separate artwork in 0.7.20. AgentIcon renders the preset's initial.
export function providerIconId(providerId: string | null | undefined) {
  return presets.find(preset => preset.id === providerId)?.id;
}
