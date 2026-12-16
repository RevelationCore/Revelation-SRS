import { and, eq, isNull } from 'drizzle-orm';
import {
  personIdentities,
  studentDecisionNotices,
  withTenantContext,
  type DecisionNoticeEmailDispatch,
  type DecisionNoticeKind,
  type Db,
  type StudentDecisionNotice,
} from '@revelation-srs/db';

import { clockNow } from '../clock.js';
import { dateInZone, tenantTimeZone } from '../calendar/day-boundary.js';
import { addWorkingDaysFor, type CalendarDivision } from '../calendar/working-days.js';
import type { CommunicationService } from '../communications/communication-service.js';
import type { NotificationService } from '../notifications/notification-service.js';
import { readTenantSettings, type TenantSettings } from '../settings/tenant-settings.js';

import { ombudsmanSentence, resolveOmbudsman, type OmbudsmanScheme } from './ombudsman.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;
const DAY_MS = 86_400_000;

export type ReviewRouteKind = 'status' | 'ec';
type Source = 'institution' | 'general-wording';

/** Two routes, no fallback between them: status and registration decisions, and EC outcomes. */
function routeSettings(settings: TenantSettings, route: ReviewRouteKind) {
  return route === 'status' ? {
    procedureName:    settings.value<string | null>('decisionNotices.statusReview.procedureName'),
    procedureUrl:     settings.value<string | null>('decisionNotices.statusReview.procedureUrl'),
    timeLimit:        settings.value<number | null>('decisionNotices.statusReview.timeLimit'),
    timeLimitDayType: settings.value<'working-days' | 'calendar-days'>('decisionNotices.statusReview.timeLimitDayType'),
  } : {
    procedureName:    settings.value<string | null>('decisionNotices.ecReview.procedureName'),
    procedureUrl:     settings.value<string | null>('decisionNotices.ecReview.procedureUrl'),
    timeLimit:        settings.value<number | null>('decisionNotices.ecReview.timeLimit'),
    timeLimitDayType: settings.value<'working-days' | 'calendar-days'>('decisionNotices.ecReview.timeLimitDayType'),
  };
}

/** General wording used while the institution has not set a value (SME-72 item 3). */
export const GENERAL_WORDING = {
  statusProcedure: 'the appeals procedure or complaints procedure in your student handbook or on our website',
  ecProcedure:     'the procedure for asking for a review of an exceptional circumstances decision, in your student handbook or on our website',
  noTimeLimit:     'Ask as soon as possible: the procedure sets a time limit.',
  support:         'Your students’ union or student advice service can help you.',
  supportContact:  'the registry',
} as const;

/** The review route a notice names, with where each value came from. */
export interface ReviewRoute {
  route:            ReviewRouteKind;
  procedureName:    string;
  procedureNameSource: Source;
  procedureUrl:     string | null;
  timeLimit:        number | null;
  timeLimitDayType: 'working-days' | 'calendar-days';
  /** The date to ask by (YYYY-MM-DD), or null while no time limit is set. */
  askBy:            string | null;
  supportContact:   string | null;
  supportSource:    Source;
}

export interface NotifyInput {
  personId:          string;
  kind:              DecisionNoticeKind;
  subjectEntityType: string;
  subjectEntityId:   string;
  route:             ReviewRouteKind;
  /** The decision part of the notice (outcome, reason for the student, dates, conditions, consequences). */
  title:             string;
  body:              string;
  /** Where the portal notification links, relative to the portal. */
  linkPath:          string;
  emailTemplateKey:  string;
  /** Extra email template values; the service adds portalUrl, askByLine and supportContact. */
  emailPayload?:     Record<string, unknown>;
  actorId:           string;
}

const formatDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * BL-699 (SME-72): what every student decision notice shares. The review
 * route comes from the institution's settings, or general wording while they
 * are unset (a decision is never held for it); the ombudsman follows the
 * institution's nation; the notice goes to the portal always and by email to
 * every address on record; and each notice is recorded once as sent.
 */
export class DecisionNoticeService {
  constructor(
    private readonly db: Db,
    private readonly notifications: Pick<NotificationService, 'deliver'>,
    private readonly communications: Pick<CommunicationService, 'dispatch'>,
    private readonly portalAppUrl?: string,
  ) {}

  async reviewRouteFor(tenantId: string, route: ReviewRouteKind, sentAt: Date = clockNow()): Promise<ReviewRoute> {
    const settings = await readTenantSettings(this.db, tenantId);
    return this.#route(tenantId, settings, route, sentAt);
  }

  async ombudsmanFor(tenantId: string): Promise<{ scheme: OmbudsmanScheme; source: string }> {
    return resolveOmbudsman((await readTenantSettings(this.db, tenantId)).value<CalendarDivision>('calendar.division'));
  }

  /** The review-route, support and ombudsman paragraphs every notice ends with. */
  routeParagraphs(route: ReviewRoute, scheme: OmbudsmanScheme): string[] {
    const procedure = route.procedureUrl ? `${route.procedureName} (${route.procedureUrl})` : route.procedureName;
    const deadline = route.askBy ? `Ask by ${formatDate(route.askBy)}.` : GENERAL_WORDING.noTimeLimit;
    return [
      `If you think this decision is wrong, you can ask for it to be reviewed under ${procedure}. The grounds for asking are set out in the procedure. ${deadline}`,
      route.supportContact ? `For independent advice, contact ${route.supportContact}.` : GENERAL_WORDING.support,
      ombudsmanSentence(scheme),
    ];
  }

  async notify(tenantId: string, input: NotifyInput): Promise<StudentDecisionNotice> {
    const settings = await readTenantSettings(this.db, tenantId);
    const sentAt = clockNow();
    const route = await this.#route(tenantId, settings, input.route, sentAt);
    const { scheme, source } = resolveOmbudsman(settings.value<CalendarDivision>('calendar.division'));
    const portalBody = [input.body, ...this.routeParagraphs(route, scheme)].join('\n\n');

    // The portal notice always goes: it is the student's own record (an Art. 18 restriction does not stop it).
    const notification = await this.notifications.deliver(tenantId, {
      personId: input.personId, category: 'decision', title: input.title, body: portalBody, linkUrl: input.linkPath,
    });

    const portalUrl = `${this.portalAppUrl ?? ''}${input.linkPath}`;
    const payload = {
      portalUrl,
      askByLine: route.askBy ? ` To ask for a review, ask by ${formatDate(route.askBy)}.` : '',
      supportContact: route.supportContact ?? GENERAL_WORDING.supportContact,
      noticeText: `${input.title}\n\n${portalBody}`,
      ...input.emailPayload,
    };
    const emailDispatches: DecisionNoticeEmailDispatch[] = [];
    let templateVersion: number | null = null;
    const addresses = await this.#addresses(tenantId, input.personId);
    if (addresses.length === 0) emailDispatches.push({ dispatchId: null, addressKind: null, statusCode: 'no-address' });
    for (const a of addresses) {
      try {
        const sent = await this.communications.dispatch(tenantId, {
          templateKey: input.emailTemplateKey, channelCode: 'email', subjectEntityType: 'person', subjectEntityId: input.personId,
          recipientRef: a.address, payload,
        }, input.actorId);
        templateVersion = sent.templateVersion ?? templateVersion;
        emailDispatches.push({ dispatchId: sent.dispatchId, addressKind: a.kind, statusCode: sent.statusCode });
      } catch {
        emailDispatches.push({ dispatchId: null, addressKind: a.kind, statusCode: 'failed' });
      }
    }

    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.insert(studentDecisionNotices).values({
      tenantId: tenantId as Uuid, personId: input.personId as Uuid, noticeKind: input.kind,
      subjectEntityType: input.subjectEntityType, subjectEntityId: input.subjectEntityId as Uuid,
      portalTitle: input.title, portalBody, portalNotificationId: notification.id as Uuid,
      emailTemplateKey: input.emailTemplateKey, emailTemplateVersion: templateVersion, emailDispatches,
      reviewRoute: { ...route }, ombudsmanSchemeCode: scheme.code, ombudsmanContentVersion: scheme.contentVersion, ombudsmanSource: source,
      notifiedAt: sentAt, createdBy: input.actorId,
    }).returning());
    return row!;
  }

  async noticesFor(tenantId: string, subjectEntityType: string, subjectEntityId: string): Promise<StudentDecisionNotice[]> {
    return withTenantContext(this.db, tenantId, (tx) => tx.select().from(studentDecisionNotices).where(and(
      eq(studentDecisionNotices.tenantId, tenantId as Uuid),
      eq(studentDecisionNotices.subjectEntityType, subjectEntityType),
      eq(studentDecisionNotices.subjectEntityId, subjectEntityId as Uuid),
    )));
  }

  async #route(tenantId: string, settings: TenantSettings, route: ReviewRouteKind, sentAt: Date): Promise<ReviewRoute> {
    const { procedureName: name, procedureUrl, timeLimit, timeLimitDayType } = routeSettings(settings, route);
    const support = settings.value<string | null>('decisionNotices.supportContact');
    let askBy: string | null = null;
    if (timeLimit) {
      const due = timeLimitDayType === 'calendar-days'
        ? new Date(sentAt.getTime() + timeLimit * DAY_MS)
        : await addWorkingDaysFor(this.db, tenantId, sentAt, timeLimit, 'institutional');
      askBy = dateInZone(due, await tenantTimeZone(this.db, tenantId)); // the institution's date (BL-737)
    }
    return {
      route,
      procedureName: name ?? (route === 'status' ? GENERAL_WORDING.statusProcedure : GENERAL_WORDING.ecProcedure),
      procedureNameSource: name ? 'institution' : 'general-wording',
      procedureUrl,
      timeLimit, timeLimitDayType, askBy,
      supportContact: support, supportSource: support ? 'institution' : 'general-wording',
    };
  }

  /** Every address on record (at most two): the student may not read one of them. */
  async #addresses(tenantId: string, personId: string): Promise<Array<{ kind: 'personal' | 'institutional'; address: string }>> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select({
      institutional: personIdentities.emailInstitutional, personal: personIdentities.emailPersonal,
    }).from(personIdentities).where(and(
      eq(personIdentities.tenantId, tenantId as Uuid), eq(personIdentities.personId, personId as Uuid),
      isNull(personIdentities.recordedUntil), isNull(personIdentities.validTo),
    )).limit(1));
    const out: Array<{ kind: 'personal' | 'institutional'; address: string }> = [];
    if (row?.personal) out.push({ kind: 'personal', address: row.personal });
    if (row?.institutional && row.institutional.toLowerCase() !== row.personal?.toLowerCase()) out.push({ kind: 'institutional', address: row.institutional });
    return out;
  }
}
