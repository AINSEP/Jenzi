import { runPhonePreview, type PreviewPhoneRunner } from '@jenzi/preview/server';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { listenTcp, type PortPlan } from '../port-plan.ts';

export const bindExpoPhoneRuntime = (portPlan: PortPlan, reporter?: Pick<ErrorReporter, 'record'>): PreviewPhoneRunner =>
  input => runPhonePreview({ ...input, portPlan, listenTcp, reporter });
