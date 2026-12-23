import * as fs from 'node:fs/promises';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import { createSkillFileReader } from '@jini-ai/agent-plugins/lifecycle';
import { adaptLegacyAuthorize, requireToolPermission } from '@jini-ai/cms/core';
import { SkillInputError, validateSkillMarkdown } from '@jini-ai/agentic/skills/install';
import { resolveSkillLayout, type SkillSiteHost } from '@jini-ai/agentic/skills/site/layout';
import { createHttpClient, createNodeGuardedHttpPorts, guardedFetch } from '@jini-ai/platform/http/guarded';
import { filesystem, archiveReader, yamlReader } from './install-adapters.ts';

// Tovu's skill site host, scoped to one Jenzi profile with no overrides or legacy records.
export function skillLayoutForProfile(dataDir: string) {
  const host: SkillSiteHost = {
    overrideEnvVar: 'JENZI_INTERNAL_SKILLS_DIR',
    legacyStateFileNames: [],
    processEnv: () => ({}),
    resolveSiteRoot: () => dataDir,
    filesystem, archiveReader, yamlReader,
    readFrontmatterField: ({ markdown, key }) => {
      if (key !== 'name' && key !== 'description') return;
      try { return validateSkillMarkdown({ markdown, yamlReader })[key]; }
      catch (error) { if (!(error instanceof SkillInputError)) throw error; }
    },
    createFileReader: ({ skillRoot }) => createSkillFileReader({ skillRoot, filesystem: fs }),
    installers: new Map(),
    requireToolPermission: (input, optional) =>
      requireToolPermission({ ...input, authorize: adaptLegacyAuthorize({ authorize: input.authorize }) }, optional),
    reportLifecycleEvent: () => {},
    reportSkippedFolder: () => console.warn('[Jenzi] Skipped an unreadable installed skill.'),
  };
  return resolveSkillLayout({ siteDir: dataDir, host });
}

// Jini supplies the commit-pinned GitHub reader. Bind Tovu's DNS-pinned outbound client under it.
export function createSkillFetch(trackClient: (client: HttpClientPort) => HttpClientPort = client => client): typeof fetch {
  const client = trackClient(createHttpClient({
    ...createNodeGuardedHttpPorts({}),
    userAgent: 'Jenzi',
    policy: { allowedSchemes: ['https'], denyPrivateAddresses: true, devHostAllowlist: [], maxRedirects: 0,
      connectTimeoutMs: 10_000, maxResponseBytes: 16 * 1024 * 1024, maxDecompressedBytes: 16 * 1024 * 1024 },
  }));
  return (input, init) => {
    if (typeof input !== 'string' || new URL(input).origin !== 'https://api.github.com') {
      throw new SkillInputError({ message: 'Skills can only be downloaded from public GitHub repositories.' });
    }
    return guardedFetch({ client, url: input, timeoutMs: 10_000 },
      { headers: init?.headers, signal: init?.signal ?? undefined, redirect: 'error', totalDeadlineMs: 30_000 });
  };
}
