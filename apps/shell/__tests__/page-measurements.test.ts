import { afterEach, expect, it, vi } from 'vitest';
import * as telemetry from '../src/app/browser-telemetry';

const shell = vi.hoisted(() => ({
  route: '/',
  changed: () => {},
  finished: vi.fn(),
}));
vi.mock('../src/app/history.hooks', () => ({
  navigation: {
    readRoute: () => shell.route,
    subscribe({ onChange }: { onChange: () => void }) {
      shell.changed = onChange;
      return () => {};
    },
  },
}));
vi.mock('../src/shared/api', () => ({
  browserObservability: { record: vi.fn(), recordFinished: shell.finished },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('times shell navigation until commit and abandons replaced views without recording the app ID', () => {
  vi.stubGlobal('window', { location: { origin: 'https://example.test' } });
  const clock = vi.spyOn(performance, 'now').mockReturnValue(10);
  const stop = telemetry.installPageMeasurements();
  try {
    shell.route = '/workspace?app=first';
    shell.changed();
    clock.mockReturnValue(50);
    shell.route = '/workspace?app=second';
    shell.changed();
    expect(shell.finished).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'view', name: '/workspace', durationMs: 40, outcome: 'abandoned',
    }));
    telemetry.shellCommitted('/workspace?app=first');
    clock.mockReturnValue(125);
    telemetry.shellCommitted(shell.route);
    expect(shell.finished).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'view', name: '/workspace', durationMs: 75, outcome: 'ready',
    }));
    shell.route = '/settings?tab=agents';
    shell.changed();
    clock.mockReturnValue(155);
    telemetry.shellCommitted(shell.route);
    expect(shell.finished).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'view', name: '/settings', durationMs: 30, outcome: 'ready',
    }));
    shell.route = '/settings?tab=language';
    shell.changed();
    telemetry.shellCommitted(shell.route);
    expect(shell.finished).toHaveBeenCalledTimes(3);
  } finally {
    stop();
  }
});
