import { importedOmission } from '../../asset-references.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ToolInputError } from '@jini-ai/core';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { createShippingOperations, shippingCapabilities, ShippingInputError, type BackupPushResult, type ShippingTransport, type CloudflareStatus, type SourcePushReceipt } from '@jenzi/shipping/server';
import type { bindSecrets } from './secrets.ts';
import { hasReactWeb, appIdPattern, type AppSummary, type Operations } from '../../../src/shared/contracts.ts';
import { shippingPath } from '../../../src/shared/shell-pages.ts';
import type { createProjects } from '../../projects.ts';
import type { bindAppBackend } from './app-backend.ts';
import type { AgentToolScope } from '../../project-tools.ts';

export { staleCode, isShippingTool, shippingCapabilities, watchSourcePushReceipt, type ShippingTransport } from '@jenzi/shipping/server';

type ShippingTool = keyof typeof shippingCapabilities;
type OwnerShippingTool = 'shipping.cloudflare_connection' | 'shipping.cloudflare_save' | 'shipping.credential_save' | 'shipping.providers';
export type ShippingDispatchOutput = Operations[Exclude<ShippingTool, 'shipping.push' | 'shipping.publish'>]['output']
  | BackupPushResult | { pushed: false; message: string };
export type OwnerShippingOutput = Operations[OwnerShippingTool]['output'];

type ApprovalScope = Pick<AgentToolScope, 'windowId' | 'onConfirm'>;
export interface ShippingSlice {
  dispatch(tool: ShippingTool, input: Record<string, unknown>, signal: AbortSignal, scope?: ApprovalScope): Promise<ShippingDispatchOutput>;
  ownerDispatch(tool: OwnerShippingTool, input: Record<string, unknown>, signal: AbortSignal): Promise<OwnerShippingOutput>;
  watchReceipt(input: Record<string, unknown>): Promise<(receive: (receipt: SourcePushReceipt | null) => void, receivePages: (receipt: CloudflareStatus) => void, receivePublished: (urls: string[]) => void) => () => void>;
  download(request: IncomingMessage, response: ServerResponse, path: string): Promise<void>;
}

export function bindShipping({ projects, appBackend, origin, ownerId, secrets, transport, reporter, trackClient }: {
  reporter: Pick<ErrorReporter, 'record'>;
  trackClient?: Parameters<typeof createShippingOperations>[0]['trackClient'];
  secrets: Pick<ReturnType<typeof bindSecrets>, 'shippingRows' | 'resolveForTool' | 'openShipping' | 'saveShipping' | 'cloudflareConnection' | 'saveCloudflare' | 'openCloudflare'>; transport?: ShippingTransport;
  projects: Pick<ReturnType<typeof createProjects>, 'readShippingSource'> & { location(id: string): string; summary: (id: string) => Promise<AppSummary> };
  appBackend: ReturnType<typeof bindAppBackend>; origin: string; ownerId: string;
}): ShippingSlice {
  async function app(value: unknown, purpose?: 'github-source' | 'source-zip') {
    if (typeof value !== 'string' || !appIdPattern.test(value)) throw new ToolInputError({ message: 'Choose an app to ship.' });
    const found = await projects.summary(value).catch(error => { if (error?.code !== 'ENOENT') throw error; });
    if (!found) throw new ToolInputError({ message: 'App not found.' });
    const source = purpose === 'github-source';
    const linkedZip = purpose === 'source-zip' && found.platform === 'linked' && !found.facesError;
    const supported = source ? !found.facesError : linkedZip || hasReactWeb(found);
    if (!supported || (await appBackend.status(value)).state !== 'disabled') {
      throw new ToolInputError({ message: source ? 'Choose a Web, Mobile or Both app without a local backend.' :
        'Shipping is available only for React web apps without a local backend.' });
    }
    return found;
  }
  function windowBinding(windowId: unknown) {
    if (typeof windowId !== 'string' || !appIdPattern.test(windowId)) throw new ToolInputError({ message: 'Open this app in the owning Jenzi window.' });
    return JSON.stringify([ownerId, windowId]);
  }
  const shipping = createShippingOperations({ location: projects.location, ownerId, transport, reporter, trackClient, resolveApp: app, readSource: projects.readShippingSource, importedOmission,
    windowBinding, isId: (value): value is string => typeof value === 'string' && appIdPattern.test(value),
    connectionPath: shippingPath, downloadPath: (id, planId) => '/api/ship/' + id + '/download/' + planId,
    secrets,
  });

  async function download(request: IncomingMessage, response: ServerResponse, path: string) {
    response.setHeader('Cache-Control', 'no-store');
    if (request.method !== 'GET' || request.headers.host !== new URL(origin).host ||
        request.headers['sec-fetch-site'] !== 'same-origin' || request.headers.authorization !== undefined) {
      response.writeHead(403).end();
      return;
    }
    const match = /^\/api\/ship\/([\da-f-]{36})\/download\/([\da-f-]{36})$/.exec(path);
    if (!match || !appIdPattern.test(match[1]!)) { response.writeHead(404).end(); return; }
    try { await app(match[1], 'source-zip'); }
    catch { response.writeHead(404).end(); return; }
    const result = shipping.takeDownload(match[1], match[2]!);
    if (!result.ok) { response.writeHead(result.code === 'PLAN_EXPIRED' ? 410 : 404).end(); return; }
    const { archive } = result.plan;
    response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': archive.size,
      'Content-Disposition': 'attachment; filename="' + archive.name + '"', 'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer' });
    const reader = archive.stream().getReader();
    try {
      while (!response.destroyed) {
        const { done, value } = await reader.read();
        if (done) break;
        await new Promise<void>((resolve, reject) => response.write(value, error => error ? reject(error) : resolve()));
      }
      response.end();
    } catch (error) {
      // A browser that left already destroyed the response; that is not a failure.
      if (!response.destroyed) reporter?.record({ error: new Error('A source download stopped early.', { cause: error }), step: 'Send a source download', operation: 'jenzi.shipping' });
      response.destroy();
    }
    finally {
      // After a failed read, cancel rejects with that same failure; the response is already closed.
      try { await reader.cancel().catch(() => {}); }
      finally { reader.releaseLock(); }
    }
  }
  // Ship has its own pnpm installation. Translate its published validation marker to the
  // same Jini class as the shell's HTTP and delegated tool error mappings.
  function rethrow(error: unknown): never {
    if (error instanceof ShippingInputError) throw new ToolInputError({ message: error.message }, { cause: error });
    throw error;
  }
  return {
    dispatch: (...args) => shipping.dispatch(...args).catch(rethrow),
    ownerDispatch: (...args) => shipping.ownerDispatch(...args).catch(rethrow),
    async watchReceipt(input) {
      const principalId = windowBinding(input.windowId);
      const { id } = await app(input.id, 'github-source');
      return (receive, receivePages, receivePublished) => shipping.watchReceipt(id, principalId, receive, receivePages, receivePublished);
    },
    download,
  };
}
