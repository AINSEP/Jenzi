import type { ValidatedPluginArchive } from '@jini-ai/agent-plugins/lifecycle/yauzl';
import type { InstalledAgentPlugin } from '@jini-ai/core/contracts/site/agent-plugins-lifecycle';
import type { PluginPackageFile } from '@jini-ai/core/contracts/site/host-node';

export type AgentPluginOrigin = 'bundled' | 'operator-installed';

export type AgentPluginSkillInput = { id: string; skill?: string; file?: string };
export type AgentPluginSkillContent = { pluginId: string; skillName: string; guidance: string; files: readonly string[]; note?: string };

export type AgentPluginFileInput = { id: string; file: string; archiveDigest?: string };
/** One package file: its text, or why there is none (binary, too large, a link, unreadable). */
export type AgentPluginFile = PluginPackageFile;

export interface AgentPluginRow {
  pluginId: string;
  displayName: string;
  version: string | null;
  description: string | null;
  keywords: string[];
  skills: { name: string; summary?: string }[];
  mcpServerIds: string[];
  enabled: boolean;
  origin: AgentPluginOrigin;
  archiveDigest: string;
  files: string[];
  /** The regular plugin this one is the face of. Present means the Plugins screen owns the switch. */
  providerPlugin?: string;
}

/** What the service needs from a store. Both the memory double and the Jini adapter pass one contract suite. */
export type AgentPluginInstallReview = (plugin: Pick<InstalledAgentPlugin, 'pluginId' | 'version'>) => Promise<void>;

export interface AgentPluginStore {
  list(): Promise<AgentPluginRow[]>;
  installFolder(path: string, review?: AgentPluginInstallReview): Promise<void>;
  installZip(bytes: Uint8Array, validated?: ValidatedPluginArchive, review?: AgentPluginInstallReview): Promise<void>;
  setEnabled(pluginId: string, enabled: boolean, actor: string): Promise<void>;
  remove(pluginId: string): Promise<void>;
  reconcileLinked?(pluginId: string, resolveEnabled: () => Promise<boolean>): Promise<boolean>;
}

/** Regular Plugins owns the switch; switching a linked face switches it. */
export interface ProviderActivationPort {
  isEnabled(providerPluginId: string): Promise<boolean>;
  setEnabled(providerPluginId: string, enabled: boolean): Promise<void>;
  /** The agent plugin the regular plugin names as its face. A face's manifest alone links nothing. */
  faceOf(providerPluginId: string): Promise<string | undefined>;
}

export interface AgentPluginsService {
  list(): Promise<AgentPluginRow[]>;
  installFolder(path: string, review?: AgentPluginInstallReview): Promise<void>;
  installZip(bytes: Uint8Array, review?: AgentPluginInstallReview): Promise<void>;
  setEnabled(pluginId: string, enabled: boolean): Promise<void>;
  uninstall(pluginId: string): Promise<void>;
  /** The port the future Plugins bridge calls: true when the id is the face of a regular plugin. */
  isLinked(pluginId: string): Promise<boolean>;
  /** Mirror each linked plugin's state onto its face. Call at boot and after the Plugins switch changes. */
  syncLinked(): Promise<string[]>;
}

/** What the page talks to: the service over HTTP in the app, a fake in tests. */
export interface AgentPluginsClient {
  readFile(pluginId: string, file: string, archiveDigest: string): Promise<AgentPluginFile>;
  list(): Promise<AgentPluginRow[]>;
  installFolder(path: string): Promise<void>;
  installZip(fileName: string, bytes: Uint8Array): Promise<void>;
  setEnabled(pluginId: string, enabled: boolean): Promise<void>;
  uninstall(pluginId: string): Promise<void>;
}
