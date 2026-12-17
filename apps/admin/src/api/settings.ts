import { api } from './client.js';

/** BL-632/633: the institution settings catalogue, with the values in force. */

export interface SettingOption { code: string; label: string }

export interface SettingType {
  kind:         'boolean' | 'integer' | 'text' | 'choice' | 'choice-list' | 'date-time' | 'id-list' | 'time-zone';
  min?:         number;
  max?:         number;
  unit?:        string;
  maxLength?:   number;
  pattern?:     string;
  patternHint?: string;
  options?:     SettingOption[];
  minItems?:    number;
}

export interface Setting {
  key:              string;
  section:          string;
  label:            string;
  type:             SettingType;
  default:          unknown;
  defaultRationale: string;
  purpose:          string;
  effect:           string;
  consequence:      string;
  owner:            string;
  setupDecision:    boolean;
  checklistItem:    string | null;
  reference:        string;
  value:            unknown;
  source:           'institution' | 'product-default' | 'not-set';
  lastChange:       { changedBy: string; changedAt: string } | null;
}

export interface SettingsSection { code: string; title: string; description: string }

export interface SettingsCatalogue {
  sections:     SettingsSection[];
  settings:     Setting[];
  unrecognised: string[];
}

export function getSettingsCatalogue(): Promise<SettingsCatalogue> {
  return api.get<SettingsCatalogue>('/api/v1/tenant/configuration/catalogue');
}

/** Replaces one section: settings named take the value given, the rest return to the product default. */
export function saveSettingsSection(section: string, values: Record<string, unknown>): Promise<Record<string, unknown>> {
  return api.put<Record<string, unknown>>(`/api/v1/tenant/configuration/sections/${section}`, { values });
}
