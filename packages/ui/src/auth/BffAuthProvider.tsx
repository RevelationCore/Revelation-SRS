import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

import type { JwtPayload } from './jwt.js';
import { SessionExpiryWarning } from './SessionExpiryWarning.js';
import { devSignIn, fetchSession, onSessionActivity, onSignedOutElsewhere, signIn, signOut, type BffSession } from './session.js';

/** BL-326: how long before the session ends the warning appears (WCAG 2.2.1 asks for at least 20 seconds). */
export const SESSION_WARNING_MS = 2 * 60 * 1000;

/**
 * Authentication state from the BFF session (ADR-026): the browser never
 * sees a token. `user` keeps the claim names screens already use.
 */
export interface BffAuthValue {
  authenticated:  boolean;
  user:           JwtPayload | null;
  roles:          string[];
  /** SRS person UUID (srs_person_id), for self-service screens. */
  personId:       string | null;
  isReady:        boolean;
  /** True when a session this tab had has ended (expired, or signed out in another tab). */
  sessionExpired: boolean;
  /** Sign in at the BFF, coming back to returnTo. */
  signIn:         (returnTo?: string) => void;
  /** Development and test only: a session from a pasted development token. */
  devLogin:       (token: string) => Promise<boolean>;
  logout:         () => void;
  /** Re-read the session (after a development sign-in, say). */
  reload:         () => Promise<void>;
}

const Ctx = createContext<BffAuthValue | null>(null);

function toUser(s: BffSession): JwtPayload | null {
  if (!s.authenticated || !s.sub) return null;
  return {
    sub: s.sub,
    ...(s.displayName ? { name: s.displayName, preferred_username: s.displayName } : {}),
    ...(s.email ? { email: s.email } : {}),
    ...(s.tenantId ? { tenant_id: s.tenantId } : {}),
    ...(s.srsPersonId ? { srs_person_id: s.srsPersonId } : {}),
    realm_access: { roles: s.roles ?? [] },
    exp: s.expiresAt ? Math.floor(new Date(s.expiresAt).getTime() / 1000) : 0,
    iat: 0,
  };
}

export function BffAuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<BffSession>({ authenticated: false });
  const [isReady, setIsReady] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  const reload = useCallback(async () => {
    const s = await fetchSession().catch((): BffSession => ({ authenticated: false }));
    setSession((prev) => {
      if (prev.authenticated && !s.authenticated) setSessionExpired(true);
      if (s.authenticated) setSessionExpired(false);
      return s;
    });
    setIsReady(true);
  }, []);

  useEffect(() => { void reload(); }, [reload]);
  // Another tab signed out: this tab's session has gone too (ADR-026 item 10).
  useEffect(() => onSignedOutElsewhere(() => {
    setSession({ authenticated: false });
    setSessionExpired(true);
  }), []);

  // BL-326: when the session will end. Any request through the BFF restarts
  // the idle window, up to the absolute limit; GET /bff/session is not polled,
  // because reading it extends the session too.
  const [deadline, setDeadline] = useState<number | null>(null);
  const [warning, setWarning] = useState(false);
  useEffect(() => {
    setDeadline(session.authenticated && session.expiresAt ? Date.parse(session.expiresAt) : null);
    setWarning(false);
  }, [session]);
  useEffect(() => onSessionActivity(() => {
    if (!session.authenticated || !session.idleSeconds) return;
    const absolute = session.absoluteExpiresAt ? Date.parse(session.absoluteExpiresAt) : Infinity;
    setDeadline(Math.min(absolute, Date.now() + session.idleSeconds * 1000));
    setWarning(false);
  }), [session]);
  useEffect(() => {
    if (deadline === null) return undefined;
    const now = Date.now();
    const warnAt = setTimeout(() => setWarning(true), Math.max(0, deadline - SESSION_WARNING_MS - now));
    // At the deadline, ask the BFF: another tab may have kept the session alive.
    const endAt = setTimeout(() => { setWarning(false); void reload(); }, Math.max(0, deadline - now));
    return () => { clearTimeout(warnAt); clearTimeout(endAt); };
  }, [deadline, reload]);
  const atAbsoluteLimit = session.absoluteExpiresAt !== undefined && deadline !== null && deadline >= Date.parse(session.absoluteExpiresAt);

  const devLogin = useCallback(async (token: string) => {
    const ok = await devSignIn(token);
    if (ok) await reload();
    return ok;
  }, [reload]);

  const value: BffAuthValue = {
    authenticated: session.authenticated,
    user: toUser(session),
    roles: session.roles ?? [],
    personId: session.srsPersonId ?? null,
    isReady,
    sessionExpired,
    signIn,
    devLogin,
    logout: () => { void signOut(); },
    reload,
  };
  return (
    <Ctx.Provider value={value}>
      {children}
      <SessionExpiryWarning
        open={warning && session.authenticated}
        canExtend={!atAbsoluteLimit}
        minutes={Math.max(1, Math.round(((deadline ?? Date.now()) - Date.now()) / 60_000))}
        onStay={() => { setWarning(false); if (!atAbsoluteLimit) void reload(); }}
        onSignOut={() => { void signOut(); }}
      />
    </Ctx.Provider>
  );
}

export function useBffAuth(): BffAuthValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
