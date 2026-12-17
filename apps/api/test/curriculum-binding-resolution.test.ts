/**
 * Automatic curriculum binding precedence (BP-03-002 steps 2-3, A3, E3; BL-264).
 */
import { describe, expect, it } from 'vitest';

import { resolveAutomaticBinding, type RuleSetCandidate } from '../src/platform/module-selection/binding-resolution.js';

const AT = new Date('2030-10-01T00:00:00Z');
const rs = (id: string, over: Partial<RuleSetCandidate> = {}): RuleSetCandidate => ({
  id, ruleSetCode: id.toUpperCase(), programmeRouteId: null, entryAcademicYear: null,
  validFrom: new Date('2020-01-01T00:00:00Z'), validTo: null, ...over,
});

describe('resolveAutomaticBinding', () => {
  it('binds the only all-cohort rule set (A3: no named route)', () => {
    expect(resolveAutomaticBinding([rs('default')], '2030-31', AT)).toMatchObject({ kind: 'bound', ruleSet: { id: 'default' } });
  });

  it('prefers the rule set for the student\'s entry year over the all-cohort one', () => {
    const sets = [rs('default'), rs('entry-2030', { entryAcademicYear: '2030-31' }), rs('entry-2029', { entryAcademicYear: '2029-30' })];
    expect(resolveAutomaticBinding(sets, '2030-31', AT)).toMatchObject({ kind: 'bound', ruleSet: { id: 'entry-2030' } });
    // A protected earlier cohort keeps its own rules (A5b).
    expect(resolveAutomaticBinding(sets, '2029-30', AT)).toMatchObject({ kind: 'bound', ruleSet: { id: 'entry-2029' } });
    // A cohort with no rule set of its own takes the all-cohort one.
    expect(resolveAutomaticBinding(sets, '2031-32', AT)).toMatchObject({ kind: 'bound', ruleSet: { id: 'default' } });
  });

  it('ignores another cohort\'s rule set rather than taking it as a fallback', () => {
    expect(resolveAutomaticBinding([rs('entry-2029', { entryAcademicYear: '2029-30' })], '2030-31', AT))
      .toEqual({ kind: 'stopped', reason: 'no-rule-set', ruleSetCodes: [] });
  });

  it('ignores rule sets not in force at the time of binding', () => {
    const sets = [
      rs('ended', { validTo: new Date('2030-09-01T00:00:00Z') }),
      rs('future', { validFrom: new Date('2031-01-01T00:00:00Z') }),
      rs('current'),
    ];
    expect(resolveAutomaticBinding(sets, '2030-31', AT)).toMatchObject({ kind: 'bound', ruleSet: { id: 'current' } });
    expect(resolveAutomaticBinding(sets.slice(0, 2), '2030-31', AT)).toMatchObject({ kind: 'stopped', reason: 'no-rule-set' });
  });

  it('stops when the programme has route-specific rules for the cohort, since the enrolment records no route', () => {
    const sets = [rs('default'), rs('sandwich', { programmeRouteId: 'route-1' }), rs('standard', { programmeRouteId: 'route-2', entryAcademicYear: '2030-31' })];
    expect(resolveAutomaticBinding(sets, '2030-31', AT)).toEqual({ kind: 'stopped', reason: 'route-needed', ruleSetCodes: ['SANDWICH', 'STANDARD'] });
    // A route-specific set for a different cohort does not make this cohort's choice ambiguous.
    expect(resolveAutomaticBinding([rs('default'), rs('old-route', { programmeRouteId: 'route-1', entryAcademicYear: '2025-26' })], '2030-31', AT))
      .toMatchObject({ kind: 'bound', ruleSet: { id: 'default' } });
  });

  it('stops when two rule sets match equally, whatever order the database returns them in', () => {
    const a = rs('a'); const b = rs('b');
    expect(resolveAutomaticBinding([a, b], '2030-31', AT)).toEqual({ kind: 'stopped', reason: 'ambiguous', ruleSetCodes: ['A', 'B'] });
    expect(resolveAutomaticBinding([b, a], '2030-31', AT)).toEqual({ kind: 'stopped', reason: 'ambiguous', ruleSetCodes: ['A', 'B'] });
    const y1 = rs('y1', { entryAcademicYear: '2030-31' }); const y2 = rs('y2', { entryAcademicYear: '2030-31' });
    expect(resolveAutomaticBinding([rs('default'), y1, y2], '2030-31', AT)).toMatchObject({ kind: 'stopped', reason: 'ambiguous', ruleSetCodes: ['Y1', 'Y2'] });
  });

  it('stops when the programme has no rule set', () => {
    expect(resolveAutomaticBinding([], '2030-31', AT)).toEqual({ kind: 'stopped', reason: 'no-rule-set', ruleSetCodes: [] });
  });
});
