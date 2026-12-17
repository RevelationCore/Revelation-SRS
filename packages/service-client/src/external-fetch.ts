/**
 * Calls to the internet go through the egress proxy (ADR-036 item 5).
 *
 * In-cluster calls use fetchWithTimeout directly. A call to an external host
 * uses externalFetch, which tunnels it through the deployment's egress proxy
 * (SRS_EGRESS_PROXY_URL, one listener per calling service) so the proxy can
 * hold it to the hosts that service is allowed to reach. TLS stays end to end:
 * the proxy sees only the host name.
 *
 * - In production, only https: URLs, and never without a proxy.
 * - In development and test, without SRS_EGRESS_PROXY_URL, the call goes direct.
 * - A host the proxy refuses becomes EgressDeniedError, naming the host, so
 *   the caller can say "this host is not allowed for this deployment" rather
 *   than report a timeout.
 */
import { fetch as undiciFetch, ProxyAgent, type RequestInit as UndiciRequestInit } from 'undici';

import { DEFAULT_OUTBOUND_TIMEOUT_MS } from './http.js';

/** The problem type an API answers with when the proxy refuses a host. */
export const EGRESS_DENIED_PROBLEM_TYPE = 'https://srs.example.com/errors/egress-denied';

export class EgressDeniedError extends Error {
  constructor(readonly host: string, readonly proxyStatus: number) {
    super(`The egress proxy refused ${host} (HTTP ${proxyStatus}): this host is not allowed for this deployment`);
    this.name = 'EgressDeniedError';
  }
}

export class EgressConfigError extends Error {
  constructor(message: string) { super(message); this.name = 'EgressConfigError'; }
}

const agents = new Map<string, ProxyAgent>();
function agentFor(proxyUrl: string): ProxyAgent {
  let agent = agents.get(proxyUrl);
  if (!agent) { agent = new ProxyAgent(proxyUrl); agents.set(proxyUrl, agent); }
  return agent;
}

/** The proxy's answer to CONNECT, when undici reports a refused tunnel. */
function refusedTunnelStatus(err: unknown): number | null {
  for (let e: unknown = err; e instanceof Error; e = (e as { cause?: unknown }).cause) {
    const m = /Proxy response \((\d{3})\)/.exec(e.message);
    if (m) return Number(m[1]);
  }
  return null;
}

/**
 * Checks the egress settings a service is about to run with (P-05): in
 * production a proxy is required. Call at startup in every service that
 * makes external calls.
 */
export function assertEgressProxyConfig(service: string, nodeEnv: string | undefined, proxyUrl: string | undefined): void {
  if (nodeEnv !== 'production') return;
  if (!proxyUrl) throw new EgressConfigError(`${service}: SRS_EGRESS_PROXY_URL must be set in production (ADR-036): external calls go through the egress proxy`);
  let url: URL;
  try { url = new URL(proxyUrl); } catch { throw new EgressConfigError(`${service}: SRS_EGRESS_PROXY_URL is not a URL: '${proxyUrl}'`); }
  if (url.protocol !== 'http:') throw new EgressConfigError(`${service}: SRS_EGRESS_PROXY_URL must be the proxy's http:// listener, not '${proxyUrl}'`);
}

/**
 * fetch for an external host, through the egress proxy, with the same
 * timeout semantics as fetchWithTimeout.
 */
export async function externalFetch(
  input:     string | URL,
  init:      RequestInit = {},
  timeoutMs: number = DEFAULT_OUTBOUND_TIMEOUT_MS,
  env:       NodeJS.ProcessEnv = process.env,
): Promise<Response> {
  const url = new URL(input);
  const production = env['NODE_ENV'] === 'production';
  const proxyUrl = env['SRS_EGRESS_PROXY_URL'] || undefined;
  if (production && url.protocol !== 'https:') throw new EgressConfigError(`External calls must use https in production, not ${url.protocol}//${url.host}`);
  if (production && !proxyUrl) throw new EgressConfigError('SRS_EGRESS_PROXY_URL is not set: external calls are refused in production without the egress proxy (ADR-036)');

  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  try {
    const res = await undiciFetch(url, {
      ...(init as unknown as UndiciRequestInit),
      signal,
      ...(proxyUrl ? { dispatcher: agentFor(proxyUrl) } : {}),
    });
    return res as unknown as Response;
  } catch (err) {
    const status = proxyUrl ? refusedTunnelStatus(err) : null;
    if (status !== null) throw new EgressDeniedError(url.host, status);
    throw err;
  }
}
