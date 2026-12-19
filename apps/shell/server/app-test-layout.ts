import type { Files } from '../src/shared/contracts.ts';

const folders: Files = {
  '__tests__/unit/README.md': 'Mirror the source tree here with unit tests for individual functions and components.\n',
  '__tests__/integration/README.md': 'Put tests for components and services working together here.\n',
  '__tests__/e2e/README.md': 'Put end-to-end tests for complete user journeys here.\n',
};

export const addAppTestLayout = (files: Files): Files => ({ ...folders, ...files });

function isTest(path: string) {
  return /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path) &&
    (/(?:^|\/)(?:__tests__|tests?)\//i.test(path) || /(?:^|[./_-])(?:test|spec)\.[^./]+$/i.test(path)
      || /(?:^|\/)test-[^/]+$/i.test(path));
}

export function isAppTestPath(path: string) {
  return Object.hasOwn(folders, path) || isTest(path);
}

export const testPaths = (files: Files) => Object.keys(files).filter(isTest).sort();
