/**
 * Which document signer a deployment may use (D-20, BL-497): the local-key
 * signer, whose key no one holds custody of, only in development and test;
 * OpenBao transit by default anywhere else; refuse where nothing is issued.
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  LocalKeySigner, OpenBaoTransitSigner, RefusingSigner, assertDocumentSignerConfig, documentSignerMode, signerFromEnv,
} from '../src/platform/progression/document-signer.js';

const OPENBAO = { DOCUMENT_SIGNER: 'openbao-transit', OPENBAO_ADDR: 'http://openbao.openbao.svc:8200', OPENBAO_TOKEN_FILE: '/vault/secrets/token' };

afterEach(() => { vi.unstubAllGlobals(); });

describe('document signer configuration', () => {
  it('development and test default to the local key', () => {
    expect(documentSignerMode('development', {})).toBe('local-key');
    expect(signerFromEnv('test', {})).toBeInstanceOf(LocalKeySigner);
  });

  it('anywhere else defaults to OpenBao transit, and refuses to start without it configured', () => {
    expect(documentSignerMode('production', {})).toBe('openbao-transit');
    expect(() => assertDocumentSignerConfig('srs-api', 'production', {})).toThrow(/Refusing to start srs-api in 'production'.*OPENBAO_ADDR.*OPENBAO_TOKEN_FILE/);
    expect(() => signerFromEnv('staging', {})).toThrow(/OPENBAO_ADDR/);
  });

  it('refuses the local key outside development and test, even with a PEM', () => {
    const pem = 'unused';
    for (const nodeEnv of ['production', 'staging']) {
      expect(() => assertDocumentSignerConfig('srs-api', nodeEnv, { DOCUMENT_SIGNER: 'local-key', DOCUMENT_SIGNING_KEY_PEM: pem }))
        .toThrow(/local-key is for development and test only/);
    }
  });

  it('accepts OpenBao transit with an address and a token file, and refuse anywhere', () => {
    expect(() => assertDocumentSignerConfig('srs-api', 'production', OPENBAO)).not.toThrow();
    expect(signerFromEnv('production', OPENBAO)).toBeInstanceOf(OpenBaoTransitSigner);
    expect(() => assertDocumentSignerConfig('srs-worker', 'production', { DOCUMENT_SIGNER: 'refuse' })).not.toThrow();
    expect(signerFromEnv('production', { DOCUMENT_SIGNER: 'refuse' })).toBeInstanceOf(RefusingSigner);
  });

  it('rejects an unknown mode', () => {
    expect(() => documentSignerMode('production', { DOCUMENT_SIGNER: 'hsm' })).toThrow(/must be local-key, openbao-transit or refuse/);
  });

  it('the refusing signer answers 503 and signs nothing', async () => {
    const signer = new RefusingSigner();
    await expect(signer.activeKey('t')).rejects.toMatchObject({ statusCode: 503 });
    await expect(signer.sign('t', { issueId: 'i', contentHash: 'c', pdfSha256: 'p', verificationCode: 'v' })).rejects.toMatchObject({ statusCode: 503 });
  });

  it('OpenBao transit reads the agent token file on each call, so a renewed token is used', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bao-token-'));
    const file = join(dir, 'token');
    writeFileSync(file, 'first\n');
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get('X-Vault-Token') ?? '');
      return Promise.resolve(new Response('{}', { status: 500 }));
    }));
    const signer = signerFromEnv('production', { ...OPENBAO, OPENBAO_TOKEN_FILE: file });
    await expect(signer.activeKey('t')).rejects.toThrow(/OpenBao key lookup failed/);
    writeFileSync(file, 'renewed\n');
    await expect(signer.activeKey('t')).rejects.toThrow(/OpenBao key lookup failed/);
    expect(seen).toEqual(['first', 'renewed']);
  });

  it('OpenBao transit signs with the key version it looked up, so a rotation in between cannot mislabel the signature (BL-683)', async () => {
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('/keys/')) return Promise.resolve(Response.json({ data: { latest_version: 3, keys: { '3': { public_key: pem } } } }));
      bodies.push(JSON.parse(init?.body as string) as Record<string, unknown>);
      // Rotated meanwhile: a server ignoring key_version would answer with v4.
      return Promise.resolve(Response.json({ data: { signature: bodies[0]?.['key_version'] === 3 ? 'vault:v3:c2ln' : 'vault:v4:c2ln' } }));
    }));
    const signer = new OpenBaoTransitSigner('http://bao', 'tok');
    const payload = { issueId: 'i', contentHash: 'c', pdfSha256: 'p', verificationCode: 'v' };
    await expect(signer.sign('t', payload)).resolves.toMatchObject({ algorithm: 'ES256' });
    expect(bodies[0]).toMatchObject({ key_version: 3, marshaling_algorithm: 'jws' });

    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.includes('/keys/')
      ? Response.json({ data: { latest_version: 3, keys: { '3': { public_key: pem } } } })
      : Response.json({ data: { signature: 'vault:v4:c2ln' } }))));
    await expect(signer.sign('t', payload)).rejects.toThrow(/another key version than v3/);
  });
});
