import { describe, expect, it } from 'vitest';
import { agentPluginSchemaUrl, readProviderPlugin, validateAgentPluginManifest } from '../src/manifest';

const base = { $schema: agentPluginSchemaUrl, name: 'demo-plugin' };

describe('Agent Plugins Specification 1.0.0 manifest', () => {
  it('accepts the minimal manifest', () => {
    const result = validateAgentPluginManifest(base);
    expect(result.ok).toBe(true);
  });

  it('rejects a manifest with no $schema', () => {
    const result = validateAgentPluginManifest({ name: 'demo-plugin' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(' ')).toMatch(/\$schema/);
  });

  it.each([['Upper_Case'], ['a'.repeat(65)], ['a--b'], ['-lead'], ['trail-'], ['a..b'], ['']])(
    'rejects the bad name %j', name => {
      const result = validateAgentPluginManifest({ ...base, name });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors.join(' ')).toMatch(/name/);
    });

  it('reports an unknown top-level field without rejecting', () => {
    const result = validateAgentPluginManifest({ ...base, surprise: 1 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.warnings.join(' ')).toMatch(/surprise/);
  });

  it('rejects something that is not an object', () => {
    expect(validateAgentPluginManifest('nope').ok).toBe(false);
  });

  it('reads extensions.jini.providerPlugin as the link and ignores a malformed one', () => {
    expect(readProviderPlugin({ ...base, extensions: { jini: { providerPlugin: 'analytics-posthog' } } })).toBe('analytics-posthog');
    expect(readProviderPlugin({ ...base, extensions: { jini: { providerPlugin: 'Bad Id!' } } })).toBeUndefined();
    expect(readProviderPlugin(base)).toBeUndefined();
  });
});
