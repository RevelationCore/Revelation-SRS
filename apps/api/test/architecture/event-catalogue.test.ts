/**
 * ADR-038 (BL-570): the event catalogue the outbox validates against
 * (packages/domain/src/events/catalogue.generated.ts) is the same as the
 * published schemas and registry. Regenerate both with
 * `pnpm --filter @revelation-srs/domain generate:schemas`.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EVENT_CATALOGUE, EVENT_TYPES } from '@revelation-srs/domain';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

describe('the event catalogue (ADR-038, BL-570)', () => {
  it('has every event type, with the registry\'s schema, version and partition key', async () => {
    const registry = JSON.parse(await readFile(join(REPO, 'schemas/events/registry.json'), 'utf8')) as {
      events: Array<{ subject: string; version: string; schemaPath?: string; partitionKey?: string }>;
    };
    expect(Object.keys(EVENT_CATALOGUE).sort()).toEqual([...new Set(Object.values(EVENT_TYPES))].sort());
    for (const e of registry.events) {
      const entry = EVENT_CATALOGUE[e.subject];
      expect(entry, e.subject).toBeDefined();
      expect(entry!.version).toBe(e.version);
      expect(entry!.partitionKey).toBe(e.partitionKey ?? null);
      const schema: unknown = e.schemaPath ? JSON.parse(await readFile(join(REPO, e.schemaPath), 'utf8')) : null;
      expect(entry!.schema, `${e.subject}: regenerate the catalogue`).toEqual(schema);
    }
  });
});
