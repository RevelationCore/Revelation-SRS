import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  LayoutDashboard, Users, ListChecks, GraduationCap, Activity, Landmark,
  BarChart3, Settings, Server, Clock, LogOut, ShieldCheck, Inbox, HeartHandshake, Mail, AlarmClock, Menu, X,
} from 'lucide-react';
import { useEffect, useState, type ComponentType } from 'react';
import { useAuth } from '../auth/AuthContext.js';
import {
  DialogClose, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, DialogTrigger, getDisplayName, SheetContent, SkipLink,
} from '@revelation-srs/ui';
import { DemoBanner } from './DemoBanner.js';
import { userHasAnyPermission } from '../auth/RequirePermission.js';
import type { Permission } from '@revelation-srs/domain';
import { api } from '../api/client.js';

// ── Nav primitives ────────────────────────────────────────────────────────────

function NavItem({ to, label, end, icon: Icon }: { to: string; label: string; end?: boolean; icon?: ComponentType<{ className?: string }> }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `flex items-center gap-2.5 px-3 py-1.5 text-sm rounded-md transition-colors ${
          isActive
            ? 'bg-primary-50 text-primary-700 font-medium'
            : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
        }`
      }
    >
      {Icon && <Icon className="h-4 w-4 shrink-0" />}
      {label}
    </NavLink>
  );
}

function SubItem({ to, label }: { to: string; label: string }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `flex items-center pl-8 pr-3 py-1.5 text-sm rounded-md transition-colors ${
          isActive
            ? 'bg-primary-50 text-primary-700 font-medium'
            : 'text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900'
        }`
      }
    >
      {label}
    </NavLink>
  );
}

function SectionNavLink({ to, icon: Icon, children }: { to: string; icon?: ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <NavLink
      to={to}
      end
      className={({ isActive }) =>
        `flex items-center gap-2.5 px-3 pt-4 pb-1 text-xs font-semibold uppercase tracking-wider transition-colors ${
          isActive ? 'text-primary-600' : 'text-neutral-600 hover:text-neutral-700'
        }`
      }
    >
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
      {children}
    </NavLink>
  );
}

function Divider() {
  return <div className="my-2 border-t border-neutral-100" />;
}

function SectionLabel({ icon: Icon, children }: { icon?: ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2.5 px-3 pt-4 pb-1 text-xs font-semibold uppercase tracking-wider text-neutral-600 select-none">
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
      {children}
    </p>
  );
}

/**
 * The Deadlines item, with the count of the caller's deadlines needing
 * attention (ADR-041): fetched on load and every 60 seconds.
 */
function DeadlinesNavItem() {
  const [count, setCount] = useState<{ count: number; missed: number } | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => api.get<{ count: number; missed: number }>('/api/v1/case-deadlines/attention-count')
      .then((c) => { if (live) setCount(c); }).catch(() => undefined);
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => { live = false; clearInterval(timer); };
  }, []);
  return (
    <NavLink
      to="/deadlines"
      className={({ isActive }) =>
        `flex items-center gap-2.5 px-3 py-1.5 text-sm rounded-md transition-colors ${
          isActive ? 'bg-primary-50 text-primary-700 font-medium' : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
        }`
      }
    >
      <AlarmClock className="h-4 w-4 shrink-0" />
      Deadlines
      {count && count.count > 0 && (
        <span
          className={`ml-auto rounded-full px-1.5 text-xs font-medium ${count.missed > 0 ? 'bg-danger-600 text-white' : 'bg-warning-100 text-warning-800'}`}
          aria-label={count.missed > 0 ? `${count.count} need attention, ${count.missed} missed` : `${count.count} need attention`}
        >
          {count.count}
        </span>
      )}
    </NavLink>
  );
}

// ── Sidebar nav ───────────────────────────────────────────────────────────────

/**
 * The navigation, used twice: in the fixed sidebar from 768 px up, and in a
 * modal side sheet on narrower screens and at high zoom (BL-316, WCAG 1.4.10).
 */
function SidebarBody({ onLogout, displayName, roles, inSheet = false }: {
  onLogout: () => void; displayName: string | null; roles: string[]; inSheet?: boolean;
}) {
  const can = (...permissions: Permission[]) => userHasAnyPermission(roles, permissions);
  const canViewStudents = can('student:read:all');
  const canViewTasks = can('workflow-task:complete');
  const canViewModuleSelectionProposals = can('module-selection:decide', 'module-selection:read:all');
  const canViewModuleRegistrationRequests = can('module-registration:decide');
  const canViewIdentityChangeRequests = can('student:decide');
  const canViewExamBoards = can('exam-board:read');
  const canExamineExternally = can('exam-board:read:appointed');
  const canViewEngagement = can(
    'engagement:event:read',
    'engagement:timeline:read',
    'engagement:policy:read',
    'engagement:alert:read',
  );
  const canViewRegulatory = can('regulatory:read');
  const canViewEnrolmentReporting = can('enrolment:read:all');
  const canViewAdministration = can(
    'config:read',
    'globalisation:read',
    'rule:read',
    'workflow:read',
    'feature-flag:read',
    'integration:read',
    'audit-log:read',
  );
  const canViewOperations = can('environment:read', 'integration:read', 'adjustment:fulfil', 'delivery:fulfil', 'email-simulator:use');
  const canViewModeration = can('mark:write');
  const canViewRegulatoryCollections = can('regulatory:write');
  const canViewIdentityResolution = can('identity-resolution:read', 'identity:manage');
  const canViewRightsRequests = can('rights-request:manage', 'retention:enforce');
  const canViewAuditReview = can('audit-review:manage');
  const canViewPgrSupervision = can('pgr-case:read');
  const canViewAdjustmentCases = can('adjustment-case:read:all');
  const canViewWellbeing = can('disability:read', 'mental-health-case:read', 'early-warning:read');
  const canViewGovernance = canViewModeration || canViewRegulatoryCollections
    || canViewIdentityResolution || canViewRightsRequests || canViewAuditReview || canViewPgrSupervision
    || canViewAdjustmentCases;
  return (
    <>
      {/* Brand */}
      {inSheet ? (
        <div className="flex h-14 items-center justify-between px-4 border-b border-neutral-100 flex-shrink-0">
          <DialogTitle className="text-sm font-bold text-primary-700">Revelation SRS</DialogTitle>
          <DialogClose aria-label="Close menu" className="rounded p-1 text-neutral-500 hover:bg-neutral-100">
            <X className="h-5 w-5" aria-hidden="true" />
          </DialogClose>
        </div>
      ) : (
        <div className="flex h-14 items-center px-4 border-b border-neutral-100 flex-shrink-0">
          <Link to="/" className="text-sm font-bold text-primary-700 tracking-tight leading-tight">
            Revelation<br />
            <span className="text-xs font-semibold text-primary-600 tracking-widest">SRS</span>
          </Link>
        </div>
      )}

      {/* Scrollable nav */}
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 py-3">
        <NavItem to="/dashboard" label="Dashboard" end icon={LayoutDashboard} />
        {can('application:read') && <NavItem to="/applications" label="Applications" icon={Inbox} />}
        {(can('clearing:decide') || can('clearing:review')) && <NavItem to="/clearing" label="Clearing" icon={Inbox} />}
        {canViewStudents && <NavItem to="/students" label="Students" icon={Users} />}
        {canViewTasks && <NavItem to="/tasks" label="Tasks" end icon={ListChecks} />}
        {can('case-deadline:read') && <DeadlinesNavItem />}
        {can('email:read') && <NavItem to="/email" label="Email" icon={Mail} />}
        {canViewModuleSelectionProposals && <NavItem to="/module-selection-proposals" label="Module selection" end icon={ListChecks} />}
        {canViewModuleRegistrationRequests && <NavItem to="/module-registration-requests" label="Registration requests" end icon={ListChecks} />}
        {can('registration:read') && <NavItem to="/registration" label="Registration" icon={ListChecks} />}
        {!can('registration:read') && can('financial-registration:read') && <NavItem to="/registration/checks" label="Fees and registration" icon={ListChecks} />}
        {can('status-case:read') && <NavItem to="/status-cases" label="Status cases" icon={ListChecks} />}
        {can('academic-exception:approve') && <NavItem to="/credit-approvals" label="Credit & exception approvals" end icon={ListChecks} />}
        {can('circumstances:decide') && <NavItem to="/ec-determinations" label="EC determinations" end icon={ListChecks} />}
        {canViewIdentityChangeRequests && <NavItem to="/identity-change-requests" label="Identity change requests" end icon={ListChecks} />}
        {canViewExamBoards && <NavItem to="/exam-boards" label="Exam boards" icon={GraduationCap} />}
        {canExamineExternally && <NavItem to="/external-examining" label="External examining" icon={GraduationCap} />}
        {can('module-selection:configure', 'curriculum-binding:read') && <NavItem to="/programme-rules" label="Programme rules" icon={ListChecks} />}
        {can('catalogue:write') && <NavItem to="/assessment-structures" label="Assessment structures" icon={ListChecks} />}
        {can('catalogue:write') && <NavItem to="/exam-timings" label="Exam timings" icon={Clock} />}
        {canViewEngagement && <NavItem to="/engagement" label="Engagement" icon={Activity} />}
        {can('graduation:read') && <NavItem to="/graduation" label="Graduation" icon={GraduationCap} />}
        {can('document:verify') && <NavItem to="/document-verification" label="Verify a document" end icon={ShieldCheck} />}
        {can('curriculum-publication:read') && <NavItem to="/curriculum-publications" label="Curriculum publications" icon={ListChecks} />}

        {canViewRegulatory && <>
          <Divider />
          <SectionNavLink to="/regulatory" icon={Landmark}>Regulatory</SectionNavLink>
          <SubItem to="/regulatory/hesa" label="HESA" />
          <SubItem to="/regulatory/ucas" label="UCAS" />
          <SubItem to="/regulatory/slc"  label="SLC" />
          <SubItem to="/regulatory/ukvi" label="UKVI" />
          <SubItem to="/regulatory/ofs"  label="OfS" />
        </>}

        {canViewWellbeing && <>
          <Divider />
          <SectionNavLink to="/wellbeing" icon={HeartHandshake}>Wellbeing</SectionNavLink>
          {can('disability:read') && <SubItem to="/wellbeing/disability-cases" label="Disability support" />}
          {can('mental-health-case:read') && <SubItem to="/wellbeing/mental-health-cases" label="Mental health" />}
          {canViewAdjustmentCases && <SubItem to="/governance/adjustment-cases" label="Adjustment cases" />}
        </>}

        {canViewGovernance && <>
          <Divider />
          <SectionLabel icon={ShieldCheck}>Governance</SectionLabel>
          {canViewModeration && <SubItem to="/governance/moderation" label="Moderation" />}
          {canViewRegulatoryCollections && <SubItem to="/governance/regulatory-collections" label="Regulatory collections" />}
          {canViewIdentityResolution && <SubItem to="/governance/identity-resolution" label="Identity resolution" />}
          {canViewRightsRequests && <SubItem to="/governance/rights-requests" label="Rights requests" />}
          {canViewAuditReview && <SubItem to="/governance/audit-review" label="Audit review" />}
          {canViewPgrSupervision && <SubItem to="/governance/pgr-supervision" label="PGR supervision" />}
          {canViewPgrSupervision && <SubItem to="/governance/pgr-progress-review" label="PGR progress review" />}
          {canViewPgrSupervision && <SubItem to="/governance/pgr-examination" label="PGR examination" />}
          {canViewPgrSupervision && <SubItem to="/governance/pgr-completion" label="PGR completion" />}
          {canViewAdjustmentCases && <SubItem to="/governance/adjustment-cases" label="Adjustment cases" />}
        </>}

        {(canViewEnrolmentReporting || canViewRegulatory) && <>
          <Divider />
          <SectionNavLink to="/reporting" icon={BarChart3}>Reporting</SectionNavLink>
          {canViewEnrolmentReporting && <SubItem to="/reporting/enrolments" label="Enrolments" />}
          {canViewRegulatory && <SubItem to="/reporting/regulatory-status" label="Regulatory status" />}
          {canViewRegulatory && <SubItem to="/reporting/foi" label="FOI / SAR" />}
        </>}

        {canViewAdministration && <>
          <Divider />
          <SectionNavLink to="/tenant-admin" icon={Settings}>Administration</SectionNavLink>
          {can('config:read') && <SubItem to="/tenant-admin/config" label="Configuration" />}
          {can('config:read') && <SubItem to="/tenant-admin/value-sets" label="Value sets" />}
          {can('globalisation:read') && <SubItem to="/tenant-admin/globalisation" label="Globalisation" />}
          {can('rule:read') && <SubItem to="/tenant-admin/rules" label="Academic rules" />}
          {can('calendar:read') && <SubItem to="/tenant-admin/selection-windows" label="Selection windows" />}
          {can('calendar:read') && <SubItem to="/tenant-admin/working-days" label="Working-day calendar" />}
          {can('timetable:read') && <SubItem to="/tenant-admin/timetables" label="Timetables" />}
          {can('workflow:read') && <SubItem to="/tenant-admin/workflows" label="Workflows" />}
          {can('workflow:write') && <SubItem to="/tenant-admin/workflows/start" label="Start a workflow" />}
          {can('feature-flag:read') && <SubItem to="/tenant-admin/flags" label="Feature flags" />}
          {can('integration:read') && <SubItem to="/tenant-admin/integrations" label="Integrations" />}
          {can('audit-log:read') && <SubItem to="/tenant-admin/audit" label="Audit log" />}
        </>}

        {canViewOperations && <>
          <Divider />
          <SectionNavLink to="/operations" icon={Server}>Operations</SectionNavLink>
          {can('environment:read') && <SubItem to="/operations/environment" label="Environment" />}
          {can('integration:read') && <SubItem to="/operations/integrations" label="Integrations" />}
          {can('adjustment:fulfil', 'delivery:fulfil') && <SubItem to="/operations/integration-tasks" label="Integration tasks" />}
          {can('email-simulator:use') && <SubItem to="/operations/email-simulator" label="Email simulator" />}
        </>}
      </nav>

      {/* User footer */}
      <div className="flex-shrink-0 border-t border-neutral-100 px-4 py-4">
        {displayName && (
          <p className="text-xs font-medium text-neutral-700 truncate mb-1" title={displayName}>
            {displayName}
          </p>
        )}
        <button
          onClick={onLogout}
          className="flex items-center gap-1.5 text-xs text-neutral-600 hover:text-neutral-900 transition-colors"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign out
        </button>
      </div>
    </>
  );
}

// ── Layout ────────────────────────────────────────────────────────────────────

export function Layout({ children }: { children: React.ReactNode }) {
  const { logout, user, roles, sessionExpired } = useAuth();
  const navigate    = useNavigate();
  const { t }       = useTranslation();
  const displayName = user ? getDisplayName(user) : null;
  const [menuOpen, setMenuOpen] = useState(false);
  // Following a link in the sheet closes it.
  const { pathname } = useLocation();
  useEffect(() => { setMenuOpen(false); }, [pathname]);
  // If the window widens to the sidebar layout, the sheet closes.
  useEffect(() => {
    if (!menuOpen || typeof window.matchMedia !== 'function') return;
    const wide = window.matchMedia('(min-width: 768px)');
    const close = () => { if (wide.matches) setMenuOpen(false); };
    close();
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, [menuOpen]);

  function handleLogout() {
    logout();
    navigate('/login');
  }

  if (sessionExpired) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-neutral-50 px-4 text-center">
        <Clock className="h-12 w-12 text-neutral-300" aria-hidden="true" />
        <h1 className="mt-4 text-xl font-semibold text-neutral-800">{t('auth.sessionExpired')}</h1>
        <a
          href="/login"
          className="mt-6 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
        >
          {t('auth.signInWithKeycloak')}
        </a>
      </div>
    );
  }

  return (
    <DialogRoot open={menuOpen} onOpenChange={setMenuOpen}>
    <div className="flex h-screen overflow-hidden bg-neutral-50">
      <SkipLink />
      <aside className="hidden md:flex fixed inset-y-0 left-0 z-20 w-56 flex-col bg-white border-r border-neutral-200">
        <SidebarBody onLogout={handleLogout} displayName={displayName} roles={roles} />
      </aside>

      {/* Narrow screens and high zoom: the menu is a modal side sheet (WCAG 1.4.10, 2.1.2, 2.4.3) */}
      <DialogPortal>
        <DialogOverlay className="md:hidden" />
        <SheetContent className="md:hidden" aria-describedby={undefined}>
          <SidebarBody onLogout={handleLogout} displayName={displayName} roles={roles} inSheet />
        </SheetContent>
      </DialogPortal>

      {/* Content area, offset by the sidebar from 768 px up */}
      <div className="flex flex-col flex-1 md:ml-56 min-w-0 overflow-hidden">
        <header className="md:hidden flex h-12 items-center justify-between border-b border-neutral-200 bg-white px-4 flex-shrink-0">
          <DialogTrigger aria-label="Open menu" className="rounded p-1.5 text-neutral-500 hover:bg-neutral-100">
            <Menu className="h-5 w-5" aria-hidden="true" />
          </DialogTrigger>
          <span className="text-sm font-bold text-primary-700">Revelation SRS</span>
          <div className="w-8" />
        </header>
        <DemoBanner />
        <main id="main-content" tabIndex={-1} className="flex-1 min-h-0 overflow-y-auto px-4 py-6 md:px-8 md:py-8 max-w-6xl w-full">
          {children}
        </main>
      </div>
    </div>
    </DialogRoot>
  );
}
