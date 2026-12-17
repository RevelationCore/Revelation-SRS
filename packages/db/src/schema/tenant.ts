import { boolean, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * One row per institution.  All user-data tables carry tenant_id FK to this table.
 * No RLS on this table - it is read by system administrator role only.
 */
export const tenants = pgTable('tenant', {
  id:            uuid('id').primaryKey().defaultRandom(),
  code:          text('code').notNull().unique(),
  name:          text('name').notNull(),
  configuration: jsonb('configuration').notNull().$type<Record<string, unknown>>().default({}),
  createdAt:     timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  active:        boolean('active').notNull().default(true),
  demoMode:      boolean('demo_mode').notNull().default(false),
});

export type Tenant       = typeof tenants.$inferSelect;
export type NewTenant    = typeof tenants.$inferInsert;

/**
 * SME-45, SME-56, SME-57 (BL-555): what a production tenant declared about
 * its jurisdiction when it was provisioned. Append-only; the database refuses
 * a declaration outside the Beta scope (see migration 0018).
 */
export const tenantJurisdictionDeclarations = pgTable('tenant_jurisdiction_declaration', {
  id:                                 uuid('id').primaryKey().defaultRandom(),
  tenantId:                           uuid('tenant_id').notNull().references(() => tenants.id),
  nationCode:                         text('nation_code').notNull(),
  ofsRegistrationCategoryCode:        text('ofs_registration_category_code').notNull(),
  providerTypeCode:                   text('provider_type_code').notNull(),
  franchisedOrSubcontractedProvision: boolean('franchised_or_subcontracted_provision').notNull(),
  apprenticeshipProvision:            boolean('apprenticeship_provision').notNull(),
  secondRegulatorProvision:           boolean('second_regulator_provision').notNull(),
  teachingLocationsOutsideNation:     jsonb('teaching_locations_outside_nation').notNull().$type<Array<{ name: string; nationCode: string }>>().default([]),
  partnersOutsideNation:              jsonb('partners_outside_nation').notNull().$type<Array<{ name: string; nationCode: string }>>().default([]),
  productOwnerDecisionRef:            text('product_owner_decision_ref'),
  declaredBy:                         text('declared_by').notNull(),
  declaredAt:                         timestamp('declared_at', { withTimezone: true }).notNull().defaultNow(),
});

export type TenantJurisdictionDeclaration = typeof tenantJurisdictionDeclarations.$inferSelect;
