/**
 * ADR-036 Guard 5 (BL-431): the API and the worker (which loads the same
 * configuration) read SRS_EGRESS_PROXY_URL and refuse to start in production
 * without it; both entry points call assertEgressProxyConfig.
 */
import { readFileSync } from 'node:fs';

import { assertEgressProxyConfig } from '@revelation-srs/auth';
import { afterEach, describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config.js';

const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

describe('egress proxy configuration', () => {
  it('is read from SRS_EGRESS_PROXY_URL, and required in production', () => {
    process.env = { ...saved, DATABASE_URL: 'postgresql://x@localhost/x', NODE_ENV: 'production' };
    delete process.env['SRS_EGRESS_PROXY_URL'];
    const cfg = loadConfig();
    expect(() => assertEgressProxyConfig('srs-api', cfg.nodeEnv, cfg.egressProxyUrl)).toThrow(/SRS_EGRESS_PROXY_URL must be set/);
    process.env['SRS_EGRESS_PROXY_URL'] = 'http://srs-egress-proxy:3128';
    expect(loadConfig().egressProxyUrl).toBe('http://srs-egress-proxy:3128');
  });

  it('is checked at startup by the API and the worker', () => {
    for (const entry of ['main.ts', 'worker.ts']) {
      expect(readFileSync(new URL(`../src/${entry}`, import.meta.url), 'utf8')).toMatch(/assertEgressProxyConfig\('srs-(api|worker)', config\.nodeEnv, config\.egressProxyUrl\)/);
    }
  });
});
