import { lazy, type ComponentProps } from 'react';
import type { DesignHost } from '@jenzi/design/react';
import { usePageDetails } from '../../app/page-context';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { invoke } from '../../shared/api';
import { designPath, referencePath } from '../../shared/design';

const DesignPage = lazy(() => import('@jenzi/design/react'));

const host: DesignHost = {
  tools: invoke, designPath, usePageDetails, Header: PageHeader,
  transport: {
    referenceImageUrl: referencePath,
    async uploadReference(id, boardId, file) {
      const response = await fetch(referencePath(id, boardId, undefined, file.name), {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
      });
      if (!response.ok) {
        // jini-first: glue — Display Jini upload refusals and Jenzi image validation in the same UI.
        const { error } = await response.json() as { error: string | { message: string } };
        throw new Error(typeof error === 'string' ? error : error.message);
      }
    },
    completeCapture(requestId, viewId, body, signal) {
      return fetch('/api/design/capture?' + new URLSearchParams({ request: requestId, view: viewId }), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
      });
    },
  },
};

export const Design = (props: Omit<ComponentProps<typeof DesignPage>, 'host'>) => <DesignPage {...props} host={host} />;
