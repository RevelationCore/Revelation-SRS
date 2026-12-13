import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  LayoutDashboard, UserCircle, GraduationCap, BookOpen, FileText, Calendar,
  PenSquare, ClipboardCheck, Accessibility, HeartPulse, AlertTriangle, Bell, Menu, X, LogOut,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { useAuth } from '../auth/AuthContext.js';
import { type Audience, audiencesFor } from '../auth/audiences.js';
import {
  DialogClose, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, DialogTrigger, getDisplayName, SheetContent, SkipLink,
} from '@revelation-srs/ui';
import { DemoBanner } from './DemoBanner.js';

/** Each item says which audience it is for (D-38); 'all' items show to everyone signed in. */
const NAV_ITEMS: Array<{ to: string; label: string; icon: ComponentType<{ className?: string }>; audience: Audience | 'all' }> = [
  { to: '/dashboard',     label: 'portal.nav.dashboard',     icon: LayoutDashboard, audience: 'all' },
  { to: '/profile',       label: 'portal.nav.profile',       icon: UserCircle,      audience: 'student' },
  { to: '/registration',  label: 'portal.nav.registration',  icon: ClipboardCheck,  audience: 'student' },
  { to: '/enrolments',    label: 'portal.nav.enrolments',    icon: GraduationCap,   audience: 'student' },
  { to: '/modules',       label: 'portal.nav.modules',       icon: BookOpen,        audience: 'student' },
  { to: '/results',       label: 'portal.nav.results',       icon: FileText,        audience: 'student' },
  { to: '/timetable',     label: 'portal.nav.timetable',     icon: Calendar,        audience: 'student' },
  { to: '/exams',         label: 'portal.nav.exams',         icon: PenSquare,       audience: 'student' },
  { to: '/adjustments',   label: 'portal.nav.adjustments',   icon: Accessibility,   audience: 'student' },
  { to: '/disability',    label: 'portal.nav.disability',    icon: HeartPulse,      audience: 'student' },
  { to: '/circumstances', label: 'portal.nav.circumstances', icon: AlertTriangle,   audience: 'student' },
  { to: '/notifications', label: 'portal.nav.notifications', icon: Bell,            audience: 'student' },
  { to: '/documents',     label: 'portal.nav.documents',     icon: FileText,        audience: 'student' },
  { to: '/graduation',    label: 'portal.nav.graduation',    icon: GraduationCap,   audience: 'student' },
  { to: '/applications',  label: 'portal.nav.applications',  icon: ClipboardCheck,  audience: 'applicant' },
  { to: '/research',      label: 'portal.nav.research',      icon: BookOpen,        audience: 'research' },
];

function navLinkClass({ isActive }: { isActive: boolean }) {
  return `flex items-center gap-2.5 px-3 py-2 text-sm rounded-md transition-colors ${
    isActive
      ? 'bg-primary-50 text-primary-700 font-medium'
      : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
  }`;
}

export function Layout() {
  const { logout, user, roles } = useAuth();
  const audiences        = audiencesFor(roles);
  const navigate         = useNavigate();
  const { t }            = useTranslation();
  const [mobileOpen, setMobileOpen] = useState(false);
  // The phone menu is a modal side sheet (BL-321); if the window widens to the desktop layout it closes.
  useEffect(() => {
    if (!mobileOpen || typeof window.matchMedia !== 'function') return;
    const desktop = window.matchMedia('(min-width: 768px)');
    const close = () => { if (desktop.matches) setMobileOpen(false); };
    close();
    desktop.addEventListener('change', close);
    return () => desktop.removeEventListener('change', close);
  }, [mobileOpen]);

  const displayName = user ? getDisplayName(user) : null;

  function handleLogout() {
    logout();
    navigate('/login');
  }

  const navItems = (
    <>
      {NAV_ITEMS.filter((i) => i.audience === 'all' || audiences.has(i.audience)).map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          className={navLinkClass}
          onClick={() => setMobileOpen(false)}
        >
          <Icon className="h-4 w-4 shrink-0" />
          {t(label)}
        </NavLink>
      ))}
    </>
  );

  return (
    <DialogRoot open={mobileOpen} onOpenChange={setMobileOpen}>
    <div className="flex min-h-screen bg-neutral-50">
      <SkipLink />

      {/* ── Desktop sidebar ──────────────────────────────────── */}
      <aside className="hidden md:flex fixed inset-y-0 left-0 z-20 w-52 flex-col bg-white border-r border-neutral-200">
        {/* Brand */}
        <div className="flex h-14 items-center px-4 border-b border-neutral-100 flex-shrink-0">
          <NavLink to="/dashboard" className="text-sm font-bold text-primary-700 tracking-tight leading-tight">
            Revelation<br />
            <span className="text-xs font-semibold text-primary-600 tracking-widest">Student Portal</span>
          </NavLink>
        </div>

        {/* Nav links */}
        <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 py-4 space-y-0.5">
          {navItems}
        </nav>

        {/* User footer */}
        <div className="flex-shrink-0 border-t border-neutral-100 px-4 py-4">
          {displayName && (
            <p className="text-xs font-medium text-neutral-700 truncate mb-1" title={displayName}>
              {displayName}
            </p>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-1.5 text-xs text-neutral-500 hover:text-neutral-900 transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" />
            {t('nav.signOut')}
          </button>
        </div>
      </aside>

      {/* ── Mobile menu: a modal side sheet (WCAG 2.1.2, 2.4.3, 4.1.2) ── */}
      <DialogPortal>
        <DialogOverlay className="md:hidden" />
        <SheetContent className="md:hidden" aria-describedby={undefined}>
          <div className="flex h-14 items-center justify-between px-4 border-b border-neutral-100">
            <DialogTitle className="text-sm font-bold text-primary-700">Revelation SRS</DialogTitle>
            <DialogClose
              aria-label="Close menu"
              className="rounded p-1 text-neutral-500 hover:bg-neutral-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </DialogClose>
          </div>

          <nav aria-label="Mobile navigation" className="flex-1 overflow-y-auto px-2 py-4 space-y-0.5">
            {navItems}
          </nav>

          <div className="border-t border-neutral-100 px-4 py-4">
            {displayName && (
              <p className="text-xs font-medium text-neutral-700 truncate mb-1">{displayName}</p>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-1.5 text-xs text-neutral-500 hover:text-neutral-900"
            >
              <LogOut className="h-3.5 w-3.5" />
              {t('nav.signOut')}
            </button>
          </div>
        </SheetContent>
      </DialogPortal>

      {/* ── Content area ─────────────────────────────────────── */}
      <div className="flex flex-1 flex-col md:ml-52 min-w-0">

        {/* Mobile top bar */}
        <header className="md:hidden flex h-12 items-center justify-between border-b border-neutral-200 bg-white px-4 flex-shrink-0">
          <DialogTrigger
            aria-label="Open menu"
            className="rounded p-1.5 text-neutral-500 hover:bg-neutral-100"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </DialogTrigger>
          <span className="text-sm font-bold text-primary-700">Revelation SRS</span>
          <div className="w-8" /> {/* spacer to centre brand */}
        </header>

        <DemoBanner />

        <main id="main-content" tabIndex={-1} className="flex-1 px-6 py-8 max-w-4xl w-full">
          <Outlet />
        </main>
      </div>
    </div>
    </DialogRoot>
  );
}
