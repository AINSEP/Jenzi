import { randomUUID } from 'node:crypto';

export type TrashActor = 'owner' | 'agent';
export type TrashKind = 'App' | 'Design board' | 'Screen';
export type TrashRecord = {
  id: string; entityId: string; entityType: TrashKind; title: string; trashedAt: string; by: TrashActor;
};
export const trashRecord = <Kind extends TrashKind>(entityType: Kind, entityId: string, title: string, by: TrashActor): TrashRecord & { entityType: Kind } =>
  ({ id: randomUUID(), entityId, entityType, title, by, trashedAt: new Date().toISOString() });
