import { DEFAULT_PROVIDER_PRESETS, VENDOR_API_BASE_URLS } from '@jini-ai/integrations/media-providers/catalog';
import type { ProviderPreset } from '@jini-ai/core/contracts/execution';

const { anthropic, openai } = VENDOR_API_BASE_URLS;
export const endpoints = { anthropic, openai };

export function endpoint(protocol: unknown, providerId: unknown, baseUrl: unknown) {
  if ((protocol === 'anthropic' || protocol === 'openai') &&
    protocol === providerId && baseUrl === endpoints[protocol]) return endpoints[protocol];
  return undefined;
}

export const presets: readonly ProviderPreset[] = DEFAULT_PROVIDER_PRESETS
  .filter(preset => endpoint(preset.protocol, preset.id, preset.baseUrl) !== undefined)
  .map(preset => ({ ...preset, fixedOrigin: true }));
