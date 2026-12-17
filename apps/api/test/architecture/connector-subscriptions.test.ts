/**
 * ADR-040 Guard 1 (BL-596): an external connector receives no person data
 * from general domain events. Every adapters/<target>/src *_SUBSCRIBED_SUBJECTS
 * list may hold only
 *   - an event whose EVENT_AUDIENCE is 'connector' (no person data), or
 *   - a per-target ledger subject ('target' audience) suffixed with its own
 *     target: the target system for adjustment instructions, or a delivery
 *     flow whose target system is its own.
 * And no 'connector' event's schema may carry a person identifier at any
 * depth, or be classified personal in the event registry.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EVENT_AUDIENCE, EVENT_TYPES, type EventAudience } from '@revelation-srs/domain';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { DELIVERY_FLOWS, flowSubjectToken } from '../../src/platform/delivery/flows.js';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

/** Field names that identify a person, or one of their records. */
const PERSON_IDENTIFIER = /person|student|enrolment|registration|application|applicant|candidate|husid|hesa|ucas|slc|cas[A-Z_]|uln|email|name|birth/i;

const audienceOf = new Map<string, EventAudience>(
  (Object.entries(EVENT_TYPES) as Array<[keyof typeof EVENT_TYPES, string]>).map(([k, type]) => [type, EVENT_AUDIENCE[k]]),
);

/** Every string in each exported `*_SUBSCRIBED_SUBJECTS` array literal of a source file. */
function subscribedSubjects(text: string, file: string): Array<{ list: string; subject: string }> {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
  const out: Array<{ list: string; subject: string }> = [];
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && /_SUBSCRIBED_SUBJECTS$/.test(n.name.text) && n.initializer) {
      let init: ts.Expression = n.initializer;
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression;
      if (ts.isArrayLiteralExpression(init)) {
        for (const el of init.elements) if (ts.isStringLiteralLike(el)) out.push({ list: n.name.text, subject: el.text });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(source);
  return out;
}

/** Why a connector of `target` may not subscribe to `subject`, or null. */
export function subscriptionProblem(target: string, subject: string): string | null {
  const direct = audienceOf.get(subject);
  if (direct === 'connector') return null;
  if (direct === 'internal') return 'is an internal event: it carries person data, and only SRS modules receive it';
  if (direct === 'target') return 'is a per-target instruction subscribed without its target suffix, so it would receive every target\'s';
  const dot = subject.lastIndexOf('.');
  const base = subject.slice(0, dot);
  const suffix = subject.slice(dot + 1);
  const baseAudience = audienceOf.get(base);
  if (baseAudience !== 'target') return 'is not a known event type, or a per-target subject of one';
  if (base === EVENT_TYPES.DELIVERY_REQUESTED) {
    const flow = DELIVERY_FLOWS.find((f) => flowSubjectToken(f.flowCode) === suffix);
    if (!flow) return `names no delivery flow (${suffix})`;
    return flow.targetSystem === target ? null : `is flow ${flow.flowCode}, whose target is ${flow.targetSystem}, not ${target}`;
  }
  return suffix === target ? null : `is for target ${suffix}, not ${target}`;
}

/** Person-identifying property names anywhere in a JSON schema. */
function personFields(schema: unknown, path = ''): string[] {
  if (!schema || typeof schema !== 'object') return [];
  const found: string[] = [];
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (key === 'properties' && value && typeof value === 'object') {
      for (const [name, sub] of Object.entries(value as Record<string, unknown>)) {
        if (PERSON_IDENTIFIER.test(name)) found.push(`${path}${name}`);
        found.push(...personFields(sub, `${path}${name}.`));
      }
    } else if (typeof value === 'object') {
      found.push(...personFields(value, path));
    }
  }
  return found;
}

describe('connector subscriptions (ADR-040, BL-596)', () => {
  it('the rule refuses internal events, unsuffixed instructions and other targets\' subjects', () => {
    expect(subscriptionProblem('vle', 'srs.catalogue.module-updated')).toBeNull();
    expect(subscriptionProblem('vle', 'srs.adjustment.distribution-requested.vle')).toBeNull();
    expect(subscriptionProblem('vle', 'srs.delivery.requested.f-sis-vle-01')).toBeNull();
    expect(subscriptionProblem('vle', 'srs.student.enrolled')).toMatch(/internal/);
    expect(subscriptionProblem('vle', 'srs.person.merged')).toMatch(/internal/);
    expect(subscriptionProblem('vle', 'srs.adjustment.distribution-requested')).toMatch(/without its target suffix/);
    expect(subscriptionProblem('vle', 'srs.adjustment.distribution-requested.attendance')).toMatch(/attendance, not vle/);
    expect(subscriptionProblem('vle', 'srs.delivery.requested.f-sis-lib-01')).toMatch(/target is lib/);
    expect(subscriptionProblem('vle', 'srs.delivery.requested.f-sis-nope-01')).toMatch(/names no delivery flow/);
    expect(subscriptionProblem('vle', 'srs.student.enrolled.vle')).toMatch(/not a known event type/);
  });

  it('every connector subscribes only to connector events and its own target\'s instructions', async () => {
    const problems: string[] = [];
    let lists = 0;
    for (const target of await readdir(join(REPO, 'adapters'))) {
      const srcDir = join(REPO, 'adapters', target, 'src');
      const files = await readdir(srcDir, { recursive: true }).catch(() => [] as string[]);
      for (const rel of files.filter((f) => f.endsWith('.ts'))) {
        const text = await readFile(join(srcDir, rel), 'utf8');
        if (!text.includes('_SUBSCRIBED_SUBJECTS')) continue;
        const subjects = subscribedSubjects(text, rel);
        if (subjects.length) lists += 1;
        for (const { list, subject } of subjects) {
          const problem = subscriptionProblem(target, subject);
          if (problem) problems.push(`adapters/${target}/src/${rel} ${list}: ${subject} ${problem}`);
        }
      }
    }
    expect(lists).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });

  it('no connector event carries a person identifier, or is classified personal', async () => {
    const registry = JSON.parse(await readFile(join(REPO, 'schemas/events/registry.json'), 'utf8')) as {
      events: Array<{ subject: string; schemaPath?: string; dataClass?: string }>;
    };
    const connectorTypes = [...audienceOf].filter(([, a]) => a === 'connector').map(([type]) => type);
    expect(connectorTypes.length).toBeGreaterThan(0);
    const problems: string[] = [];
    for (const type of connectorTypes) {
      const entry = registry.events.find((e) => e.subject === type);
      if (!entry?.schemaPath) { problems.push(`${type} has no schema in the registry`); continue; }
      if (entry.dataClass === 'personal' || entry.dataClass === 'special-category') problems.push(`${type} is classified ${entry.dataClass}`);
      const schema: unknown = JSON.parse(await readFile(join(REPO, entry.schemaPath), 'utf8'));
      for (const field of personFields(schema)) problems.push(`${type} carries ${field}`);
    }
    expect(problems).toEqual([]);
  });
});

/**
 * ADR-042 Guard 3 (BL-605): the broker enforces the audience. The VLE
 * connector reads only VLE_EVENTS, which holds exactly its subjects, sourced
 * from SRS_EVENTS; and every service connects with its own inbox prefix.
 */
describe('the VLE connector\'s stream, and each service\'s inbox (ADR-042)', () => {
  it('VLE_EVENTS has no subjects of its own and sources exactly VLE_SUBSCRIBED_SUBJECTS from SRS_EVENTS', async () => {
    const { VLE_SUBSCRIBED_SUBJECTS } = await import('../../../../adapters/vle/src/consumers/handlers.js');
    const stream = JSON.parse(await readFile(join(REPO, 'infra/k8s/base/nats/vle-events.json'), 'utf8')) as {
      subjects: string[]; sources: Array<{ name: string; subject_transforms: Array<{ src: string; dest: string }> }>;
    };
    expect(stream.subjects).toEqual([]);
    expect(stream.sources.map((s) => s.name)).toEqual(['SRS_EVENTS']);
    const transforms = stream.sources[0]!.subject_transforms;
    for (const t of transforms) expect(t.dest).toBe(t.src);
    expect(transforms.map((t) => t.src).sort()).toEqual([...VLE_SUBSCRIBED_SUBJECTS].sort());
  });

  it('every service connects to NATS with its own inbox prefix', async () => {
    const expected: Record<string, string> = {
      'apps/api/src/platform/integration-bus/publisher.ts': 'NATS_INBOX_PREFIX.core',
      'modules/wellbeing/src/consumers/consumer.ts': 'NATS_INBOX_PREFIX.wellbeing',
      'modules/attendance/src/consumers/consumer.ts': 'NATS_INBOX_PREFIX.attendance',
      'adapters/vle/src/consumers/vle-event-consumer.ts': 'NATS_INBOX_PREFIX.vle',
    };
    for (const [file, prefix] of Object.entries(expected)) {
      const text = await readFile(join(REPO, file), 'utf8');
      expect(text, file).toContain(`inboxPrefix: ${prefix}`);
    }
  });
});
