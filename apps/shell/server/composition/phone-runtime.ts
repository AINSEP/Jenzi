import { runPhonePreview, type PreviewPhoneRunner } from '@jenzi/preview/server';
import { listenTcp, type PortPlan } from '../port-plan.ts';

export const bindExpoPhoneRuntime = (portPlan: PortPlan): PreviewPhoneRunner =>
  input => runPhonePreview({ ...input, portPlan, listenTcp });
