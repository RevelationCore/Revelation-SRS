import {
  SETTING_SECTIONS,
  SETTINGS_CATALOGUE,
  changedSettings,
  mergeConfigurationPatch,
  settingDefinition,
  settingValueProblem,
  settingValue,
  storedValidSetting,
  unrecognisedSettings,
  validateConfigurationPatch,
} from '@revelation-srs/domain';
import { describe, expect, it } from 'vitest';

import { CALENDAR_DIVISIONS } from '../src/platform/calendar/working-days.js';
import { OBJECT_TYPES } from '../src/platform/curriculum/publication-service.js';
import { DEFAULT_AFTER_CASE_DAYS, DEFAULT_GRACE_DAYS } from '../src/platform/delivery/producers/access.js';
import { DEFAULT_MINIMUM_CELL_SIZE } from '../src/platform/privacy/aggregates.js';
import { DEFAULT_FUTURE_LIMIT_DAYS, DEFAULT_RETROSPECTIVE_LIMIT_DAYS } from '../src/platform/status-cases/status-case-service.js';

/** BL-632: the settings catalogue is complete, consistent, and agrees with the code that reads it. */

describe('the settings catalogue', () => {
  it('has one entry per key, every entry explained, in a known section', () => {
    const keys = SETTINGS_CATALOGUE.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    const sections = new Set(SETTING_SECTIONS.map((s) => s.code));
    for (const s of SETTINGS_CATALOGUE) {
      expect(sections.has(s.section), s.key).toBe(true);
      for (const text of [s.label, s.defaultRationale, s.purpose, s.effect, s.consequence, s.owner, s.reference]) expect(text.trim(), s.key).not.toBe('');
      if (s.default !== null) expect(settingValueProblem(s, s.default), s.key).toBeNull();
    }
    for (const section of sections) expect(SETTINGS_CATALOGUE.some((s) => s.section === section), section).toBe(true);
  });

  it('keeps decision and backlog codes out of the text people read first (BL-650)', () => {
    for (const s of SETTINGS_CATALOGUE) {
      for (const text of [s.label, s.purpose, s.defaultRationale, s.effect, s.consequence]) {
        expect(text, s.key).not.toMatch(/\b(SME|BL|ADR|D|F)-\d+/);
        expect(text, s.key).not.toMatch(/\btenant\b/i);
      }
    }
  });

  it('carries the checklist items and floors the BL-650 review set', () => {
    const def = (key: string) => settingDefinition(key)!;
    expect(def('ucas.reconciliation.workingDays').checklistItem).toBeNull();
    expect(def('timetabling.staleAfterHours').checklistItem).toBe('A-65');
    expect(def('admissions.applicantPortal.enabled').checklistItem).toBe('A-71');
    expect(def('ucas.outbound.transport').checklistItem).toBe('A-56');
    expect(def('curriculum.masteredBy.module').checklistItem).toBe('A-64');
    expect(def('documents.publicVerification.enabled').checklistItem).toBe('A-63');
    expect(def('moduleSelection.windowEnforcement').checklistItem).toBe('A-67');
    expect(def('nonRegistrationMinContactAttempts').type).toMatchObject({ min: 1 });
    expect(def('nonRegistrationNoticeDays').type).toMatchObject({ min: 1 });
    // BL-635 (SME-60, SME-67).
    expect(def('progression.reassessment.modulePlanType')).toMatchObject({ default: 'referral', checklistItem: 'A-33', setupDecision: true });
    expect(def('statusCase.studentRequestTypes').default).toEqual(['interruption', 'return', 'transfer']);
  });

  it('never makes a setting both a value and a group', () => {
    for (const s of SETTINGS_CATALOGUE) {
      expect(SETTINGS_CATALOGUE.some((o) => o.key.startsWith(`${s.key}.`)), s.key).toBe(false);
    }
  });

  it('states the same defaults and choices as the code that reads them', () => {
    const def = (key: string) => settingDefinition(key)!;
    expect(def('access.graceDays.withdrawn').default).toBe(DEFAULT_GRACE_DAYS.withdrawn);
    expect(def('access.graceDays.graduated').default).toBe(DEFAULT_GRACE_DAYS.graduated);
    expect(def('access.afterCaseClosedDays').default).toBe(DEFAULT_AFTER_CASE_DAYS);
    expect(def('statusCase.futureLimitDays').default).toBe(DEFAULT_FUTURE_LIMIT_DAYS);
    expect(def('statusCase.retrospectiveLimitDays').default).toBe(DEFAULT_RETROSPECTIVE_LIMIT_DAYS);
    expect(def('privacy.aggregate.minimumCellSize').default).toBe(DEFAULT_MINIMUM_CELL_SIZE);
    const division = def('calendar.division').type;
    expect(division.kind === 'choice' && division.options.map((o) => o.code)).toEqual([...CALENDAR_DIVISIONS]);
    expect(SETTINGS_CATALOGUE.filter((s) => s.key.startsWith('curriculum.masteredBy.')).map((s) => s.key.split('.')[2]))
      .toEqual([...OBJECT_TYPES]);
  });
});

describe('validating and merging a change', () => {
  it('lists every unknown key and badly typed value', () => {
    expect(validateConfigurationPatch({
      timezone: 'Europe/London',
      defaultTimezone: 'Mars/Olympus',
      access: { graceDays: { withdrawn: '90' } },
      rightToStudy: { scope: 'some' },
      clearing: { programmeIds: ['not-an-id'], opensAt: '2027-07-01' },
      statusCase: { retrospectiveConfirmerRoles: ['registry-administrator', 'registry-administrator'] },
    }).map((p) => p.field)).toEqual([
      'timezone', 'defaultTimezone', 'access.graceDays.withdrawn', 'rightToStudy.scope', 'clearing.programmeIds', 'clearing.opensAt',
      'statusCase.retrospectiveConfirmerRoles',
    ]);
    expect(validateConfigurationPatch({ access: null, statusCase: { futureLimitDays: null }, ukprn: '10000001' })).toEqual([]);
  });

  it('keeps settings not named, removes what is set to null, and drops empty groups', () => {
    const before = { access: { graceDays: { withdrawn: 45, graduated: 60 } }, timetabling: { staleAfterHours: 24 }, legacy: 1 };
    const after = mergeConfigurationPatch(before, { access: { graceDays: { withdrawn: 30 } }, timetabling: { staleAfterHours: null } });
    expect(after).toEqual({ access: { graceDays: { withdrawn: 30, graduated: 60 } }, legacy: 1 });
    expect(changedSettings(before, after)).toEqual([
      { key: 'access.graceDays.withdrawn', before: 45, after: 30 },
      { key: 'timetabling.staleAfterHours', before: 24, after: null },
    ]);
    expect(unrecognisedSettings(after)).toEqual(['legacy']);
  });
});

describe('reading a setting (BL-634)', () => {
  it('gives the institution’s value when it fits the type, and the product default otherwise', () => {
    const config = { access: { graceDays: { withdrawn: 45, graduated: 'ninety' } }, timetabling: { staleAfterHours: 0 } };
    expect(settingValue(config, 'access.graceDays.withdrawn')).toBe(45);
    expect(settingValue(config, 'access.graceDays.graduated')).toBe(90);
    expect(settingValue(config, 'timetabling.staleAfterHours')).toBe(168);
    expect(settingValue({}, 'registrationTermsVersion')).toBeNull();
    expect(storedValidSetting(config, 'access.graceDays.graduated')).toBeUndefined();
    expect(storedValidSetting({}, 'rules.builtInDefaults')).toBeUndefined();
  });

  it('refuses a key the catalogue does not have', () => {
    expect(() => settingValue({}, 'access.graceDays.expelled')).toThrow(/not in the settings catalogue/);
  });
});
