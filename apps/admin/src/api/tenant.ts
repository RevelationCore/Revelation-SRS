import { api } from './client.js';

export interface Tenant {
  tenantId:     string;
  code:         string;
  name:         string;
  active:       boolean;
  createdAt:    string;
}

export function listTenants(): Promise<Tenant[]> {
  return api.get<Tenant[]>('/api/v1/tenants');
}

export interface PlaceOutsideNation { name: string; nationCode: string }

/** SME-45 (BL-555): what a production tenant declares about its jurisdiction (A-85, A-93). */
export interface JurisdictionDeclaration {
  nationCode:                         string;
  ofsRegistrationCategoryCode:        string;
  providerTypeCode:                   string;
  franchisedOrSubcontractedProvision: boolean;
  apprenticeshipProvision:            boolean;
  secondRegulatorProvision:           boolean;
  teachingLocationsOutsideNation?:    PlaceOutsideNation[];
  partnersOutsideNation?:             PlaceOutsideNation[];
  productOwnerDecisionRef?:           string;
}

export function createTenant(body: {
  code: string;
  name: string;
  declaration: JurisdictionDeclaration;
}): Promise<{ tenantId: string }> {
  return api.post('/api/v1/tenants', body);
}

export function getTenant(tenantId: string): Promise<Tenant> {
  return api.get<Tenant>(`/api/v1/tenants/${tenantId}`);
}

export function updateTenant(tenantId: string, body: Partial<Pick<Tenant, 'name' | 'active'>>): Promise<void> {
  return api.patch(`/api/v1/tenants/${tenantId}`, body);
}
