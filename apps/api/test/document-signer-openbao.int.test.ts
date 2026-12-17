/**
 * The OpenBao transit document signer against a real OpenBao (BL-683, D-20).
 *
 * Production signs award documents only through OpenBaoTransitSigner. This
 * runs it against an OpenBao dev server: an ecdsa-p256 transit key per
 * tenant, the API's token limited to the policy in infra/k8s/base/openbao.yaml
 * verbatim, and the token read from a file, as the OpenBao agent leaves it.
 * A document issued through the API must verify through the public route and
 * offline against the published key, after a token renewal and a key rotation.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sql } from 'drizzle-orm';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';

import { OpenBaoTransitSigner, signerFromEnv, verifyDetached } from '../src/platform/progression/document-signer.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

const IMAGE = 'quay.io/openbao/openbao:2.4.1';
const ROOT_TOKEN = 'bl-683-root';
const ROOT = new URL('../../../', import.meta.url);

let bao: StartedTestContainer;
let address: string;
let ctx: TestApp;
let tokenDir: string;
let tokenFile: string;
let registryJwt: string;
let tenantCode: string;

async function baoCall(method: string, path: string, body?: unknown, token = ROOT_TOKEN): Promise<Record<string, unknown>> {
  const res = await fetch(`${address}/v1/${path}`, {
    method, headers: { 'X-Vault-Token': token, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? {} : await res.json() as Record<string, unknown>;
}

/** A token holding only the API's policy, as the agent would write it. */
async function apiToken(): Promise<string> {
  const created = await baoCall('POST', 'auth/token/create', { policies: ['srs-api'], no_default_policy: true, ttl: '1h' });
  return (created['auth'] as { client_token: string }).client_token;
}

const call = (method: 'GET' | 'POST', url: string, as: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${as}` }, ...(payload ? { payload } : {}) });

interface Issue { documentIssueId: string; verificationCode: string; contentHash: string; rendered: { pdfSha256: string; signingKeyId: string } | null }

async function graduate(name: string): Promise<string> {
  const personId = (await call('POST', '/students', registryJwt, { legalFirstName: name, legalFamilyName: 'Transit', dateOfBirth: '2000-04-05' })).json<{ personId: string }>().personId;
  const enrolmentId = (await call('POST', '/enrolments', registryJwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2023-24', startDate: '2023-09-25' })).json<{ enrolmentId: string }>().enrolmentId;
  const awardId = randomUUID();
  await ctx.db.execute(sql`
    INSERT INTO award (version_id, id, tenant_id, enrolment_id, person_id, source_case_id, qualification_code, classification_code, award_date, actor_id, valid_from, hear_document)
    VALUES (${randomUUID()}, ${awardId}, ${ctx.tenantId}, ${enrolmentId}, ${personId}, ${randomUUID()}, 'BSc', 'first', '2026-07-15', 'test', now(), '{"moduleResults":[]}'::jsonb)`);
  return awardId;
}

/** Issues a certificate and checks it verifies publicly and offline against the JWKS. */
async function issueAndVerify(name: string): Promise<Issue> {
  const issued = await call('POST', `/awards/${await graduate(name)}/documents`, registryJwt, { documentTypeCode: 'certificate', channelCode: 'digital' });
  expect(issued.statusCode, issued.body).toBe(201);
  const issue = issued.json<Issue>();

  const verified = await ctx.app.inject({ method: 'GET', url: `/public/v1/verify/${tenantCode}/${issue.verificationCode}` });
  expect(verified.json()).toMatchObject({ outcomeCode: 'valid', signature: { status: 'valid', keyId: issue.rendered!.signingKeyId } });

  const jwks = (await ctx.app.inject({ method: 'GET', url: `/public/v1/keys/${tenantCode}` })).json<{ keys: Array<{ kid: string; crv: string }> }>();
  expect(jwks.keys.find((k) => k.kid === issue.rendered!.signingKeyId)).toMatchObject({ crv: 'P-256' });
  const [row] = (await ctx.db.execute(sql`
    SELECT i.signature_jws, k.public_key_pem, k.provider_code FROM document_issue i JOIN document_signing_key k ON k.key_id = i.signing_key_id
    WHERE i.id = ${issue.documentIssueId}`)) as unknown as Array<{ signature_jws: string; public_key_pem: string; provider_code: string }>;
  expect(row!.provider_code).toBe('openbao-transit');
  const payload = { issueId: issue.documentIssueId, contentHash: issue.contentHash, pdfSha256: issue.rendered!.pdfSha256, verificationCode: issue.verificationCode };
  expect(verifyDetached(row!.signature_jws, payload, row!.public_key_pem)).toBe(true);
  expect(verifyDetached(row!.signature_jws, { ...payload, verificationCode: 'ALTERED00000' }, row!.public_key_pem)).toBe(false);
  return issue;
}

beforeAll(async () => {
  bao = await new GenericContainer(IMAGE)
    .withCommand(['server', '-dev', `-dev-root-token-id=${ROOT_TOKEN}`, '-dev-listen-address=0.0.0.0:8200'])
    .withExposedPorts(8200)
    .withWaitStrategy(Wait.forHttp('/v1/sys/health', 8200).forStatusCode(200))
    .start();
  address = `http://${bao.getHost()}:${bao.getMappedPort(8200)}`;

  // The operator's setup: the transit engine, the API policy from the manifest, a key per tenant.
  await baoCall('POST', 'sys/mounts/transit', { type: 'transit' });
  const policies = YAML.parseAllDocuments(readFileSync(new URL('infra/k8s/base/openbao.yaml', ROOT), 'utf8'))
    .map((d) => d.toJSON() as { kind?: string; data?: Record<string, string> })
    .find((d) => d?.kind === 'ConfigMap' && d.data?.['policy-api.hcl'])!;
  await baoCall('PUT', 'sys/policies/acl/srs-api', { policy: policies.data!['policy-api.hcl'] });

  tokenDir = mkdtempSync(join(tmpdir(), 'bl-683-'));
  tokenFile = join(tokenDir, 'token');
  writeFileSync(tokenFile, await apiToken());

  // The signer production builds, from production settings.
  const signer = signerFromEnv('production', { DOCUMENT_SIGNER: 'openbao-transit', OPENBAO_ADDR: address, OPENBAO_TOKEN_FILE: tokenFile });
  expect(signer).toBeInstanceOf(OpenBaoTransitSigner);
  ctx = await startTestApp({ documentSigner: signer });
  await baoCall('POST', `transit/keys/srs-documents-${ctx.tenantId}`, { type: 'ecdsa-p256' });

  registryJwt = await ctx.makeJwt({ sub: 'bao-registry', roles: ['registry-administrator'] });
  tenantCode = ((await ctx.db.execute(sql`SELECT code FROM tenant WHERE id = ${ctx.tenantId}`)) as unknown as Array<{ code: string }>)[0]!.code;
}, 180_000);

afterAll(async () => {
  await ctx?.teardown();
  await bao?.stop();
  if (tokenDir) rmSync(tokenDir, { recursive: true, force: true });
});

describe('OpenBao transit document signer (BL-683)', () => {
  it('signs an award document that verifies publicly and offline against the published key', async () => {
    await issueAndVerify('Ada');
  });

  it('reads a renewed token from the token file, and stops signing when the token is revoked', async () => {
    const old = readFileSync(tokenFile, 'utf8').trim();
    writeFileSync(tokenFile, `${await apiToken()}\n`);
    await baoCall('POST', 'auth/token/revoke', { token: old });
    await issueAndVerify('Bea');

    await baoCall('POST', 'auth/token/revoke', { token: readFileSync(tokenFile, 'utf8').trim() });
    const refused = await call('POST', `/awards/${await graduate('Cal')}/documents`, registryJwt, { documentTypeCode: 'certificate', channelCode: 'digital' });
    expect(refused.statusCode).toBeGreaterThanOrEqual(500);
    writeFileSync(tokenFile, await apiToken());
  });

  it('after a key rotation signs with the new version, and documents signed before still verify', async () => {
    const before = await issueAndVerify('Dee');
    await baoCall('POST', `transit/keys/srs-documents-${ctx.tenantId}/rotate`);
    const after = await issueAndVerify('Eli');
    expect(after.rendered!.signingKeyId).not.toBe(before.rendered!.signingKeyId);
    const again = await ctx.app.inject({ method: 'GET', url: `/public/v1/verify/${tenantCode}/${before.verificationCode}` });
    expect(again.json()).toMatchObject({ outcomeCode: 'valid', signature: { status: 'valid', keyId: before.rendered!.signingKeyId } });
  });

  it('the API policy cannot sign with another tenant\'s key or read anything else in transit', async () => {
    const token = readFileSync(tokenFile, 'utf8').trim();
    await baoCall('POST', 'transit/keys/other-key', { type: 'ecdsa-p256' });
    await expect(baoCall('POST', 'transit/sign/other-key/sha2-256', { input: Buffer.from('x').toString('base64') }, token)).rejects.toThrow(/403/);
    await expect(baoCall('POST', `transit/keys/srs-documents-${ctx.tenantId}/rotate`, undefined, token)).rejects.toThrow(/403/);
  });
});
