import { afterEach, beforeEach, expect, test } from 'vitest';
import { createPortPlan } from '../server/port-plan.ts';

let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = { JENZI_PORT: process.env.JENZI_PORT, JENZI_PORT_RANGE: process.env.JENZI_PORT_RANGE };
  delete process.env.JENZI_PORT;
  delete process.env.JENZI_PORT_RANGE;
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

// Owner 12-10: the phone preview runs Metro like `expo start --lan` on 5418, so the QR is exp://<lan-ip>:5418.
const acceptPort = { start: (port: number) => port, stop() {} };

test('the owner’s default plan pins Metro to 5418 and keeps the phone Board off it', async () => {
  const plan = createPortPlan();
  expect((await plan.bind('Metro', acceptPort)).port).toBe(5418);
  const attempted: number[] = [];
  await expect(plan.bind('phone board', { start(port) {
    attempted.push(port);
    throw Object.assign(new Error('Address in use'), { code: 'EADDRINUSE' });
  }, stop() {} })).rejects.toThrow('No free port for phone board');
  expect(attempted[0]).toBe(5419);
  expect(attempted).not.toContain(5418);
});

// TASKS 12-10: the owner's shell starts with `JENZI_PORT=5410 JENZI_PORT_RANGE=5410-5419`, and Metro came up on 5419.
// Naming the default range is still the owner's plan; only a different range or shell port is a scratch plan.
test('the owner’s plan pins Metro to 5418 when the default range is named explicitly', async () => {
  expect((await createPortPlan(5410, '5410-5419').bind('Metro', acceptPort)).port).toBe(5418);
  expect((await createPortPlan(5460, '5460-5469').bind('Metro', acceptPort)).port).toBe(5469);
  expect(createPortPlan(5411, '5410-5419').ownerDefaults).toBe(false);
});

test('automatic binds respect Chromium reservations and an explicit bind can share a port', async () => {
  const plan = createPortPlan(5460, '5460-5464', 5464);
  const metro = await plan.bind('Metro', acceptPort);
  expect(metro.port).toBe(5463);
  const exact = await plan.bind('Board API', acceptPort, 5463);
  expect(exact.port).toBe(5463);
  await exact.stop();
  expect((await plan.bind('phone board', acceptPort)).port).toBe(5462);
  await metro.stop();
  expect((await plan.bind('Metro', acceptPort)).port).toBe(5463);
});
