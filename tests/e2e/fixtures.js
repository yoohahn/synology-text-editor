import { test as base, expect } from '@playwright/test';
import { createMockDsmServer } from '../helpers/mock-dsm-server.mjs';

/**
 * Every test gets its own mock DSM server on an ephemeral port plus a fresh
 * in-memory file system, so tests can run in parallel without interfering.
 */
export const test = base.extend({
  mock: async ({}, use) => {
    const { server, state } = createMockDsmServer();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    const { port } = server.address();
    const url = `http://127.0.0.1:${port}`;
    await use({ server, state, url, port });
    await new Promise((resolve) => server.close(resolve));
  },

  // Fail any test that triggers a page error or logs console.error. This also
  // catches CSP violations, which the browser reports on the console.
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
    });
    await use(page);
    expect(errors, 'browser page errors / console errors').toEqual([]);
  },
});

export { expect };
