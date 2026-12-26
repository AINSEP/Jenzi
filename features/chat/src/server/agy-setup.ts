import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { installOwnedJsonAgent, verifyJsonAgentInstall } from '@jini-ai/mcp';
import { createAtomicWriterPort, createFileLockPort } from '@jini-ai/node-adapters/fs';
import { backupOriginalOnce, withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';

export const agyBridgeServer = 'jenzi';
const legacyAinsepServer = 'jenzi-ainsep';

async function readText(path: string) {
  try {
    if ((await lstat(path)).isSymbolicLink()) throw new Error(`Refusing to use a symlink for ${path}`);
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return null;
  }
}

function settingsObject(value: unknown) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Antigravity settings and permissions must be JSON objects.');
  }
  return value as Record<string, unknown>;
}

/** The config root is only a path for the installer. It never becomes the CLI's HOME. */
export function createAgySetup({ stateDir, configHome, connectors, legacyConnector }: {
  stateDir: string; configHome: string;
  connectors: Record<typeof agyBridgeServer, Parameters<typeof installOwnedJsonAgent>[0]['spec']>;
  legacyConnector: Parameters<typeof installOwnedJsonAgent>[0]['spec'];
}) {
  const approval = join(stateDir, 'agy-mcp-approval');
  const settings = join(configHome, '.gemini', 'antigravity-cli', 'settings.json');
  const sign = (specs: object) => createHash('sha256').update(JSON.stringify([configHome, specs])).digest('hex');
  const signature = sign(connectors);
  const legacySignature = sign({ ...connectors, [legacyAinsepServer]: legacyConnector });
  const files = {
    fileLock: createFileLockPort({ withFileLock }),
    writer: createAtomicWriterPort({ writeFileAtomicAsync, writeJsonFileAtomicAsync, backupOriginalOnce }),
  };
  /** The receipt says Jenzi wrote its entries once; the registry says whether they are still there. */
  const approved = async () => {
    const receipt = await readText(approval);
    if (receipt !== signature && receipt !== legacySignature) return false;
    return Promise.all(Object.entries(connectors).map(([serverName, spec]) => verifyJsonAgentInstall({ agentId: 'antigravity',
      spec, ctx: { home: configHome, platform: process.platform, serverName }, readFile: async ({ path }) => await readText(path) ?? '{}' })))
      .then(() => true, () => false);
  };
  /** Jenzi's own entry, switched off by the owner: their choice, and not a foreign entry in the way. */
  const switchedOff = async () => {
    const raw = await readText(join(configHome, '.gemini', 'config', 'mcp_config.json'));
    const servers = settingsObject(settingsObject(JSON.parse(raw ?? '{}')).mcpServers ?? {});
    return Object.entries(connectors).every(([name, spec]) => {
      const entry = servers[name] as { command?: unknown; args?: unknown; disabled?: unknown } | undefined;
      return entry?.disabled === true && entry.command === spec.command && isDeepStrictEqual(entry.args, spec.args);
    });
  };
  const install = async (signal: AbortSignal) => {
    await withFileLock({ lockPath: `${approval}.lock`, async run() {
      signal.throwIfAborted();
      if (await approved()) return;
      for (const [serverName, spec] of Object.entries(connectors)) {
        await installOwnedJsonAgent({ agentId: 'antigravity', allowed: true, spec,
          ctx: { home: configHome, platform: process.platform, serverName }, files });
      }
      // Jini's default preparation grants mcp(jini/*). Jenzi owns different names
      // so it can leave an existing jini connector and its grants untouched.
      await files.fileLock.withFileLock({ lockPath: `${settings}.jini-lock`, async run() {
        const raw = await readText(settings);
        const root = settingsObject(JSON.parse(raw ?? '{}'));
        const permissions = settingsObject(root.permissions === undefined ? {} : root.permissions);
        const allow = permissions.allow === undefined ? [] : permissions.allow;
        if (!Array.isArray(allow)) throw new Error('Antigravity permissions.allow must be an array.');
        const additions = Object.keys(connectors).map((name) => `mcp(${name}/*)`).filter(rule => !allow.includes(rule));
        if (!additions.length) return;
        if (raw !== null) await files.writer.backupOriginalOnce({ filePath: settings });
        await files.writer.writeText({ filePath: settings, content: JSON.stringify({ ...root,
          permissions: { ...permissions, allow: [...allow, ...additions] } }, null, 2) + '\n' }, { refuseSymlink: true });
      } }, { createParent: true, timeoutMs: 5000 });
      await files.writer.writeText({ filePath: approval, content: signature }, { refuseSymlink: true });
    } }, { createParent: true, timeoutMs: 5000 });
  };
  return {
    approved,
    install,
    /**
     * Add Jenzi's tools to Antigravity the first time it is used. There is no
     * owner prompt: existing entries and grants are merged, never replaced.
     * A failed write comes back as a notice for the chat instead of throwing.
     */
    async register(signal: AbortSignal): Promise<{ registered: true } | { registered: false; notice: string }> {
      try {
        await install(signal);
        return { registered: true };
      } catch (error) {
        if (signal.aborted) throw error;
        if (await switchedOff().catch(() => false)) return { registered: true };
        const reason = error instanceof Error ? error.message : String(error);
        // Jini's refusal to replace a foreign entry already says what to do.
        const advice = reason.includes('already has an MCP server') ? '' : ' Check that ~/.gemini is writable, then send again.';
        return { registered: false, notice: `Jenzi could not add its tools to Antigravity (${reason}).${advice}` };
      }
    },
  };
}
