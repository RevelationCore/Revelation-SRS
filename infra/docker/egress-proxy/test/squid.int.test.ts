/**
 * ADR-036 Guard 2 (BL-430): the egress proxy has no code of ours, so its
 * configuration is tested as deployed: the image built from this directory,
 * running the base squid.conf, with test allow-lists and cluster ranges.
 *
 * Two Docker networks stand in for the internet (172.31.250.0/24) and the
 * cluster (10.251.0.0/24, listed in the test cluster ranges). One HTTPS-port
 * target answers on each under several names.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect as tcp } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = new URL('../../../../', import.meta.url).pathname;
const base = join(root, 'infra/k8s/base/egress-proxy');
const id = `egress-test-${process.pid}`;
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ports: Record<string, number> = {};

beforeAll(async () => {
  docker('build', '-q', '-t', `${id}:image`, join(root, 'infra/docker/egress-proxy'));
  docker('network', 'create', '--subnet', '172.31.250.0/24', `${id}-internet`);
  docker('network', 'create', '--subnet', '10.251.0.0/24', `${id}-cluster`);
  docker('run', '-d', '--name', `${id}-ext`, '--network', `${id}-internet`, '--ip', '172.31.250.10',
    '--network-alias', 'allowed.example.test', '--network-alias', 'other.example.test',
    'python:3.12-alpine', 'python', '-m', 'http.server', '443');
  docker('run', '-d', '--name', `${id}-int`, '--network', `${id}-cluster`, '--network-alias', 'incluster.example.test',
    'python:3.12-alpine', 'python', '-m', 'http.server', '443');

  const dir = mkdtempSync(join(tmpdir(), 'egress-allow-'));
  // mkdtemp makes the directory 0700: on Linux, Squid (the proxy user) could not
  // read the bind-mounted lists and refused every request. macOS file sharing hid it.
  chmodSync(dir, 0o755);
  const lists: Record<string, string> = {
    'api.txt': 'allowed.example.test\nincluster.example.test\n172.31.250.10\n',
    'worker.txt': 'other.example.test\n',
  };
  for (const f of ['api.txt', 'api-smtp.txt', 'worker.txt', 'worker-smtp.txt', 'vle-adapter.txt', 'clamav.txt', 'alertmanager.txt', 'alertmanager-smtp.txt']) {
    writeFileSync(join(dir, f), lists[f] ?? '');
  }
  writeFileSync(join(dir, 'cidrs.txt'), '10.251.0.0/24\n');
  docker('create', '--name', `${id}-proxy`, '--network', `${id}-internet`, '--read-only', '--tmpfs', '/tmp',
    '-v', `${join(base, 'squid.conf')}:/etc/squid/squid.conf:ro`, '-v', `${dir}:/etc/squid/allow:ro`, '-v', `${join(dir, 'cidrs.txt')}:/etc/squid/cluster/cidrs.txt:ro`,
    '-p', '127.0.0.1::3128', '-p', '127.0.0.1::3129', '-p', '127.0.0.1::3130', `${id}:image`);
  docker('network', 'connect', `${id}-cluster`, `${id}-proxy`);
  docker('start', `${id}-proxy`);
  for (const [client, port] of [['api', 3128], ['worker', 3129], ['vle-adapter', 3130]] as const) {
    ports[client] = Number(docker('port', `${id}-proxy`, `${port}/tcp`).split(':').pop());
  }
  // Wait for Squid to accept connections.
  const until = Date.now() + 30_000;
  for (;;) {
    const up = await new Promise<boolean>((r) => { const c = tcp(ports['api']!, '127.0.0.1'); c.once('connect', () => { c.destroy(); r(true); }); c.once('error', () => r(false)); });
    if (up) break;
    if (Date.now() > until) throw new Error(`Squid did not start:\n${execFileSync('docker', ['logs', `${id}-proxy`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })}`);
    await new Promise((r) => setTimeout(r, 500));
  }
});

afterAll(() => {
  for (const c of ['proxy', 'ext', 'int']) { try { docker('rm', '-f', `${id}-${c}`); } catch { /* gone */ } }
  for (const n of ['internet', 'cluster']) { try { docker('network', 'rm', `${id}-${n}`); } catch { /* gone */ } }
  try { docker('rmi', `${id}:image`); } catch { /* in use or gone */ }
});

/** The status code Squid answers a CONNECT with, on a client's listener. */
function connect(client: string, target: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: ports[client], method: 'CONNECT', path: target });
    req.on('connect', (res, socket) => { socket.destroy(); resolve(res.statusCode ?? 0); });
    req.on('response', (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('error', reject);
    req.end();
  });
}
/** A plain-HTTP proxy request, which must always be refused. */
function plainProxy(client: string, url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: ports[client], method: 'GET', path: url, headers: { host: new URL(url).host } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('error', reject);
    req.end();
  });
}

describe('srs-egress-proxy as deployed', () => {
  it('tunnels a CONNECT on 443 to a host on the listener\'s list', async () => {
    expect(await connect('api', 'allowed.example.test:443')).toBe(200);
  });

  it('refuses an unlisted host, an IP literal, port 80 and plain-HTTP proxying', async () => {
    expect(await connect('api', 'unlisted.example.test:443')).toBe(403);
    expect(await connect('api', '172.31.250.10:443')).toBe(403);
    expect(await connect('api', 'allowed.example.test:80')).toBe(403);
    expect(await plainProxy('api', 'http://allowed.example.test/')).toBe(403);
  });

  it('refuses a host on another client\'s list, which that client\'s listener allows', async () => {
    expect(await connect('api', 'other.example.test:443')).toBe(403);
    expect(await connect('worker', 'other.example.test:443')).toBe(200);
  });

  it('refuses a listed name that resolves into the cluster ranges', async () => {
    expect(await connect('api', 'incluster.example.test:443')).toBe(403);
  });

  it('denies everything on a listener with an empty list', async () => {
    expect(await connect('vle-adapter', 'allowed.example.test:443')).toBe(403);
  });

  it('writes one egress.request JSON line per request, naming the client and host', async () => {
    await connect('worker', 'other.example.test:443');
    const lines = docker('logs', `${id}-proxy`).split('\n').filter((l) => l.startsWith('{'));
    const events = lines.map((l) => JSON.parse(l) as { event: string; client: string; host: string; port: string; status: string; code: string });
    expect(events.filter((e) => e.host !== '-').length).toBeGreaterThanOrEqual(9);
    expect(events.every((e) => e.event === 'egress.request')).toBe(true);
    expect(events).toContainEqual(expect.objectContaining({ client: 'worker', host: 'other.example.test', port: '443', status: 'TCP_TUNNEL' }));
    expect(events).toContainEqual(expect.objectContaining({ client: 'api', host: 'unlisted.example.test', status: 'TCP_DENIED', code: '403' }));
  });
});
