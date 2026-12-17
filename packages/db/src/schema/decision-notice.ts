import { integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { persons } from './identity.js';
import { tenants } from './tenant.js';

export type DecisionNoticeKind = 'status-case' | 'non-registration-withdrawal' | 'ec-outcome';
export type OmbudsmanSchemeCode = 'oia' | 'spso' | 'nipso';

/** What happened to one email of a notice; never the address itself. */
export interface DecisionNoticeEmailDispatch {
  dispatchId:  string | null;
  addressKind: 'personal' | 'institutional' | null;
  statusCode:  'dispatched' | 'suppressed' | 'failed' | 'no-address';
}

/**
 * BL-699 (SME-72, migration 0008): one row per decision notice sent to a
 * student, with the review route and ombudsman it named. Written once when
 * the notice is sent and never deleted; disposal scrubs its text.
 */
export const studentDecisionNotices = pgTable('student_decision_notice', {
  id:                      uuid('id').primaryKey().defaultRandom(),
  tenantId:                uuid('tenant_id').notNull().references(() => tenants.id),
  personId:                uuid('person_id').notNull().references(() => persons.id),
  noticeKind:              text('notice_kind').$type<DecisionNoticeKind>().notNull(),
  subjectEntityType:       text('subject_entity_type').notNull(),
  subjectEntityId:         uuid('subject_entity_id').notNull(),
  portalTitle:             text('portal_title').notNull(),
  portalBody:              text('portal_body').notNull(),
  portalNotificationId:    uuid('portal_notification_id'),
  emailTemplateKey:        text('email_template_key').notNull(),
  emailTemplateVersion:    integer('email_template_version'),
  emailDispatches:         jsonb('email_dispatches').$type<DecisionNoticeEmailDispatch[]>().notNull().default([]),
  reviewRoute:             jsonb('review_route').$type<Record<string, unknown>>().notNull(),
  ombudsmanSchemeCode:     text('ombudsman_scheme_code').$type<OmbudsmanSchemeCode>().notNull(),
  ombudsmanContentVersion: text('ombudsman_content_version').notNull(),
  ombudsmanSource:         text('ombudsman_source').notNull(),
  notifiedAt:              timestamp('notified_at', { withTimezone: true }).notNull(),
  createdBy:               text('created_by').notNull(),
});

export type StudentDecisionNotice = typeof studentDecisionNotices.$inferSelect;
