import { describe, expect, it } from 'vitest';
import type { AppSummary } from '../src/contract.ts';
import { appLook } from '../src/look.ts';

const app = (n: number, name = 'Chore Board'): AppSummary =>
  ({ id: `0000000${n % 10}-0000-4000-8000-0000000000${10 + n}`, name, createdAt: '2026-01-01T00:00:00Z', platform: 'react' });

describe('appLook', () => {
  it('tells apps apart by name and id, and stays the same for one app', () => {
    expect(appLook(app(1), 'Chore Board')).toEqual(appLook(app(1), 'Chore Board'));
    expect(appLook(app(1), 'Chore Board').initials).not.toEqual(appLook(app(1), 'Meal Plan').initials);
    const colours = new Set(Array.from({ length: 12 }, (_, n) => {
      const { tone, angle } = appLook(app(n), 'Chore Board');
      return `${tone}-${angle}`;
    }));
    expect(colours.size).toBeGreaterThan(3);
  });

  it('takes initials from letters and digits, never half an emoji', () => {
    expect(appLook(app(1), '🚀 Launch').initials).toBe('La');
    expect(appLook(app(1), '🚀✨').initials).toBe('We');
    expect(appLook(app(1), 'Список дел').initials).toBe('СД');
  });
});
