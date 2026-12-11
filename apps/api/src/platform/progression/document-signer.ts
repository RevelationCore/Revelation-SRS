import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { fetchWithTimeout } from '@revelation-srs/auth';
import { ServiceUnavailableError } from '@revelation-srs/domain';

/**
 * Signing issued award documents (Phase 3 D-20). A detached ES256 JWS over
 * the facts a document states, so it can be checked offline against the
 * institution's published key. Signing happens only inside document issue:
 * nothing signs arbitrary bytes on request.
 *
 *   local-key        development and test only: a PEM from the environment, or
 *                    a key generated when the process starts. Refused anywhere
 *                    else, since no one holds custody of it (D-20, BL-497)
 *   openbao-transit  production: a non-exportable key per tenant in OpenBao
 *                    (ADR-010), reached through its transit engine; the
 *                    default outside development and test
 *   refuse           a deployment that issues no award documents (a worker,
 *                    a scan target): issuing answers 503 and nothing is signed
 */
export interface SignedPayload {
  issueId: string;
  contentHash: string;
  pdfSha256: string;
  verificationCode: string;
}

export type DocumentSignerMode = 'local-key' | 'openbao-transit' | 'refuse';

export interface SignatureResult { keyId: string; algorithm: 'ES256'; jws: string }

export interface DocumentSigner {
  readonly provider: DocumentSignerMode;
  /** The key that signs now, with its public half for the JWKS. */
  activeKey(tenantId: string): Promise<{ keyId: string; publicKeyPem: string }>;
  sign(tenantId: string, payload: SignedPayload): Promise<SignatureResult>;
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** The bytes signed: a canonical JSON of the payload's fields in a fixed order. */
export function signingInput(header: Record<string, unknown>, payload: SignedPayload): { protectedHeader: string; data: Buffer } {
  const protectedHeader = b64u(JSON.stringify(header));
  const body = b64u(JSON.stringify({ issueId: payload.issueId, contentHash: payload.contentHash, pdfSha256: payload.pdfSha256, verificationCode: payload.verificationCode }));
  return { protectedHeader, data: Buffer.from(`${protectedHeader}.${body}`) };
}

/** A key id that names the key itself: the first 16 hex of the SHA-256 of its public key. */
export function keyIdFor(publicKeyPem: string): string {
  const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(der).digest('hex').slice(0, 16);
}

/** Checks a detached JWS (`header..signature`) against a public key. */
export function verifyDetached(jws: string, payload: SignedPayload, publicKeyPem: string): boolean {
  const [headerPart, , sigPart] = jws.split('.');
  if (!headerPart || !sigPart) return false;
  let header: Record<string, unknown>;
  try { header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8')) as Record<string, unknown>; } catch { return false; }
  if (header['alg'] !== 'ES256') return false;
  const { data } = signingInput(header, payload);
  return cryptoVerify('sha256', data, { key: publicKeyPem, dsaEncoding: 'ieee-p1363' }, Buffer.from(sigPart, 'base64url'));
}

export class LocalKeySigner implements DocumentSigner {
  readonly provider = 'local-key' as const;
  readonly #privateKey: KeyObject;
  readonly #publicKeyPem: string;
  readonly #keyId: string;

  constructor(privateKeyPem?: string) {
    if (privateKeyPem) {
      this.#privateKey = createPrivateKey(privateKeyPem);
    } else {
      this.#privateKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    }
    this.#publicKeyPem = createPublicKey(this.#privateKey).export({ type: 'spki', format: 'pem' }).toString();
    this.#keyId = keyIdFor(this.#publicKeyPem);
  }

  activeKey(_tenantId: string): Promise<{ keyId: string; publicKeyPem: string }> {
    return Promise.resolve({ keyId: this.#keyId, publicKeyPem: this.#publicKeyPem });
  }

  sign(_tenantId: string, payload: SignedPayload): Promise<SignatureResult> {
    const header = { alg: 'ES256', kid: this.#keyId, typ: 'srs-document+jws', b64: true };
    const { protectedHeader, data } = signingInput(header, payload);
    const signature = cryptoSign('sha256', data, { key: this.#privateKey, dsaEncoding: 'ieee-p1363' });
    return Promise.resolve({ keyId: this.#keyId, algorithm: 'ES256', jws: `${protectedHeader}..${b64u(signature)}` });
  }
}

/**
 * OpenBao transit (production): the private key never leaves OpenBao. The
 * key is `srs-documents-<tenantId>`, created by the institution as an
 * ecdsa-p256 transit key. Tested against a real OpenBao dev server in
 * document-signer-openbao.int.test.ts (BL-683).
 */
export class OpenBaoTransitSigner implements DocumentSigner {
  readonly provider = 'openbao-transit' as const;

  /**
   * `token` is the token itself or a function returning it: with the OpenBao
   * agent's token file, read on each call so a renewed token is picked up.
   */
  constructor(private readonly address: string, private readonly token: string | (() => string), private readonly mount = 'transit') {}

  #token(): string { return typeof this.token === 'string' ? this.token : this.token(); }

  async activeKey(tenantId: string): Promise<{ keyId: string; publicKeyPem: string }> {
    const { keyId, publicKeyPem } = await this.#latest(tenantId);
    return { keyId, publicKeyPem };
  }

  /** The key's latest version and its public half. */
  async #latest(tenantId: string): Promise<{ version: number; keyId: string; publicKeyPem: string }> {
    const res = await fetchWithTimeout(`${this.address}/v1/${this.mount}/keys/${keyName(tenantId)}`, { headers: { 'X-Vault-Token': this.#token() } });
    if (!res.ok) throw new Error(`OpenBao key lookup failed (${res.status})`);
    const body = await res.json() as { data: { latest_version: number; keys: Record<string, { public_key: string }> } };
    const pem = body.data.keys[String(body.data.latest_version)]!.public_key;
    return { version: body.data.latest_version, keyId: keyIdFor(pem), publicKeyPem: pem };
  }

  async sign(tenantId: string, payload: SignedPayload): Promise<SignatureResult> {
    const { version, keyId } = await this.#latest(tenantId);
    const header = { alg: 'ES256', kid: keyId, typ: 'srs-document+jws', b64: true };
    const { protectedHeader, data } = signingInput(header, payload);
    // key_version pins the version whose public key named the kid: a rotation
    // between the lookup and the signing would otherwise sign with a key the
    // header does not name (BL-683).
    const res = await fetchWithTimeout(`${this.address}/v1/${this.mount}/sign/${keyName(tenantId)}/sha2-256`, {
      method: 'POST', headers: { 'X-Vault-Token': this.#token(), 'content-type': 'application/json' },
      body: JSON.stringify({ input: data.toString('base64'), marshaling_algorithm: 'jws', key_version: version }),
    });
    if (!res.ok) throw new Error(`OpenBao signing failed (${res.status})`);
    const signed = (await res.json() as { data: { signature: string } }).data.signature; // vault:v<n>:<base64url>
    if (!signed.startsWith(`vault:v${version}:`)) throw new Error(`OpenBao signed with another key version than v${version}`);
    return { keyId, algorithm: 'ES256', jws: `${protectedHeader}..${signed.split(':').at(-1)!}` };
  }
}

const keyName = (tenantId: string) => `srs-documents-${tenantId}`;

/** Issues nothing: a deployment without a signing key answers 503 rather than sign with a key no one holds. */
export class RefusingSigner implements DocumentSigner {
  readonly provider = 'refuse' as const;
  activeKey(_tenantId: string): Promise<{ keyId: string; publicKeyPem: string }> {
    return Promise.reject(new ServiceUnavailableError('Award documents cannot be issued here: this deployment has no document signing key (DOCUMENT_SIGNER=refuse)'));
  }
  sign(tenantId: string, _payload: SignedPayload): Promise<SignatureResult> {
    return this.activeKey(tenantId).then(() => { throw new Error('unreachable'); });
  }
}

const isDevOrTest = (nodeEnv: string) => nodeEnv === 'development' || nodeEnv === 'test';

/** The signer mode: as set, else local-key in development and test and openbao-transit anywhere else. */
export function documentSignerMode(nodeEnv: string, env: NodeJS.ProcessEnv = process.env): DocumentSignerMode {
  const mode = env['DOCUMENT_SIGNER'] || (isDevOrTest(nodeEnv) ? 'local-key' : 'openbao-transit');
  if (mode !== 'local-key' && mode !== 'openbao-transit' && mode !== 'refuse') {
    throw new Error(`DOCUMENT_SIGNER must be local-key, openbao-transit or refuse, not '${mode}'`);
  }
  return mode;
}

/**
 * Refuse to start outside development and test with the local-key signer,
 * whose key no one holds custody of, or with OpenBao transit not configured
 * (D-20, BL-497).
 */
export function assertDocumentSignerConfig(service: string, nodeEnv: string, env: NodeJS.ProcessEnv = process.env): void {
  const mode = documentSignerMode(nodeEnv, env);
  const problems: string[] = [];
  if (mode === 'local-key' && !isDevOrTest(nodeEnv)) problems.push('DOCUMENT_SIGNER=local-key is for development and test only; use openbao-transit, or refuse where no award documents are issued');
  if (mode === 'openbao-transit') {
    if (!env['OPENBAO_ADDR']) problems.push('DOCUMENT_SIGNER=openbao-transit needs OPENBAO_ADDR');
    if (!env['OPENBAO_TOKEN'] && !env['OPENBAO_TOKEN_FILE']) problems.push('DOCUMENT_SIGNER=openbao-transit needs OPENBAO_TOKEN_FILE (or OPENBAO_TOKEN)');
  }
  if (problems.length > 0) throw new Error(`Refusing to start ${service} in '${nodeEnv}' (D-20, BL-497): ${problems.join('; ')}`);
}

/** The signer this deployment uses (see assertDocumentSignerConfig for what each environment may use). */
export function signerFromEnv(nodeEnv: string, env: NodeJS.ProcessEnv = process.env): DocumentSigner {
  assertDocumentSignerConfig('the document signer', nodeEnv, env);
  switch (documentSignerMode(nodeEnv, env)) {
    case 'refuse':
      return new RefusingSigner();
    case 'openbao-transit': {
      const file = env['OPENBAO_TOKEN_FILE'];
      const token = file ? () => readFileSync(file, 'utf8').trim() : env['OPENBAO_TOKEN']!;
      return new OpenBaoTransitSigner(env['OPENBAO_ADDR']!, token, env['OPENBAO_TRANSIT_MOUNT'] ?? 'transit');
    }
    case 'local-key':
      return new LocalKeySigner(env['DOCUMENT_SIGNING_KEY_PEM'] || undefined);
  }
}
