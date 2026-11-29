import { recordAuditChainsVerified, recordAuditChainVerification } from '@revelation-srs/telemetry/metrics';

import { clockNow } from '../clock.js';

import type { AuditService, ChainVerification } from './service.js';

interface Log {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

/**
 * Verifies every audit chain and its seals (BL-286): the platform chain and
 * one per tenant. For each chain it sets srs_audit_chain_problems (any
 * problem alerts the security team: AuditChainBroken) and logs the chain
 * head as `audit.chain-head`. That log line is the anchor outside the
 * database: the log stack keeps it, so a rewrite of the chain in the database
 * no longer matches what was anchored. When every chain has been checked it
 * sets the last-verified time (AuditChainVerificationStale alerts if that
 * stops).
 */
export async function verifyAuditChains(audit: AuditService, tenantIds: string[], log: Log): Promise<ChainVerification[]> {
  const results: ChainVerification[] = [];
  for (const tenantId of [null, ...tenantIds]) {
    const result = await audit.verifyChain(tenantId);
    const chain = tenantId ?? 'platform';
    recordAuditChainVerification(chain, result.problems.length);
    log.info({ event: 'audit.chain-head', chain, chainSeq: result.head?.chainSeq ?? 0, recordHash: result.head?.recordHash ?? null }, 'Audit chain head');
    if (result.problems.length > 0) {
      log.error({ event: 'audit.chain-verified', chain, problems: result.problems }, 'Audit chain failed verification');
    } else {
      log.info({ event: 'audit.chain-verified', chain, problems: [] }, 'Audit chain verified');
    }
    results.push(result);
  }
  recordAuditChainsVerified(clockNow().getTime() / 1000);
  return results;
}
