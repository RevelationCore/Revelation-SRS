import '@testing-library/jest-dom/vitest';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import { toHaveNoViolations } from 'jest-axe';
import { server } from './msw-server.mjs';

expect.extend(toHaveNoViolations);

// findBy*/waitFor default to 1s, which a page with several chained fetches
// can miss when every suite file runs in parallel; 5s removes that flake
// without hiding a real failure (a missing element still fails).
configure({ asyncUtilTimeout: 5000 });

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());
