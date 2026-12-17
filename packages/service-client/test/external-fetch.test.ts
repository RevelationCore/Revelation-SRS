/**
 * ADR-036 Guard 3 (BL-431): external calls go through the egress proxy, a
 * refusal names the host, and production refuses plain HTTP and a missing
 * proxy. The proxy here is an in-process CONNECT proxy with an allow-list,
 * like the deployed Squid; the target is a local HTTPS server with a
 * throwaway self-signed certificate.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { connect as netConnect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { assertEgressProxyConfig, EgressConfigError, EgressDeniedError, externalFetch } from '../src/external-fetch.js';

let target: Server;
let proxy: Server;
let targetPort: number;
let proxyUrl: string;
const tunnels: string[] = [];
const allowed = new Set<string>();

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'egress-test-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
    '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
  target = createHttpsServer({ key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) }, (req, res) => {
    if (req.url === '/slow') { setTimeout(() => res.end('late'), 2_000); return; }
    res.end(JSON.stringify({ path: req.url }));
  });
  await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
  targetPort = (target.address() as AddressInfo).port;
  allowed.add(`localhost:${targetPort}`);

  proxy = createHttpServer((_req, res) => { res.writeHead(403).end(); }); // plain-HTTP proxying is refused
  proxy.on('connect', (req, socket) => {
    const dest = req.url ?? '';
    tunnels.push(dest);
    if (!allowed.has(dest)) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const [, port] = dest.split(':');
    const upstream = netConnect(Number(port), '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.pipe(socket); socket.pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
  });
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
  proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  // The self-signed target: only this test process skips verification.
  process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';
});
afterAll(() => {
  delete process.env['NODE_TLS_REJECT_UNAUTHORIZED'];
  target.close(); proxy.close();
});

describe('externalFetch', () => {
  it('tunnels the call through the proxy, which sees only the host', async () => {
    tunnels.length = 0;
    const res = await externalFetch(`https://localhost:${targetPort}/bank-holidays.json`, {}, 5_000, { NODE_ENV: 'production', SRS_EGRESS_PROXY_URL: proxyUrl });
    expect(await res.json()).toEqual({ path: '/bank-holidays.json' });
    expect(tunnels).toEqual([`localhost:${targetPort}`]);
  });

  it('turns a refused host into EgressDeniedError naming the host', async () => {
    const err = await externalFetch(`https://not-allowed.localhost:${targetPort}/`, {}, 5_000, { NODE_ENV: 'production', SRS_EGRESS_PROXY_URL: proxyUrl }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EgressDeniedError);
    expect((err as EgressDeniedError).host).toBe(`not-allowed.localhost:${targetPort}`);
    expect((err as EgressDeniedError).proxyStatus).toBe(403);
  });

  it('refuses http: URLs and a missing proxy in production', async () => {
    await expect(externalFetch('http://www.gov.uk/x', {}, 1_000, { NODE_ENV: 'production', SRS_EGRESS_PROXY_URL: proxyUrl })).rejects.toBeInstanceOf(EgressConfigError);
    await expect(externalFetch('https://www.gov.uk/x', {}, 1_000, { NODE_ENV: 'production' })).rejects.toThrow(/SRS_EGRESS_PROXY_URL/);
  });

  it('goes direct in development without a proxy', async () => {
    tunnels.length = 0;
    const res = await externalFetch(`https://localhost:${targetPort}/direct`, {}, 5_000, { NODE_ENV: 'development' });
    expect(await res.json()).toEqual({ path: '/direct' });
    expect(tunnels).toEqual([]);
  });
  it('still applies the timeout through the proxy', async () => {
    const err = await externalFetch(`https://localhost:${targetPort}/slow`, {}, 200, { NODE_ENV: 'production', SRS_EGRESS_PROXY_URL: proxyUrl }).catch((e: unknown) => e);
    expect((err as Error).name).toMatch(/TimeoutError|AbortError/);
  });

});

describe('assertEgressProxyConfig', () => {
  it('requires an http:// proxy URL in production only', () => {
    expect(() => assertEgressProxyConfig('srs-api', 'production', undefined)).toThrow(/SRS_EGRESS_PROXY_URL must be set/);
    expect(() => assertEgressProxyConfig('srs-api', 'production', 'https://proxy:3128')).toThrow(/http:\/\//);
    expect(() => assertEgressProxyConfig('srs-api', 'production', 'http://srs-egress-proxy:3128')).not.toThrow();
    expect(() => assertEgressProxyConfig('srs-api', 'development', undefined)).not.toThrow();
  });
});
