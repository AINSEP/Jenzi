import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installOwnedJsonAgent } from '@jini-ai/mcp';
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
  const approved = async () => {
    const receipt = await readText(approval);
    return receipt === signature || receipt === legacySignature;
  };
  return {
    approved,
    async install(signal: AbortSignal) {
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
    },
  };
}
