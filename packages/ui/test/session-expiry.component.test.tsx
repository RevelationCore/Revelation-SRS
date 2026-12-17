/**
 * BL-326 (WCAG 2.2.1): two minutes before an idle session ends, a dialog
 * offers to extend it; extending keeps what the user typed, and any request
 * through the BFF restarts the idle window. At the absolute limit the
 * warning says the session cannot be extended.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { BffAuthProvider } from '../src/auth/BffAuthProvider.js';
import { noteSessionActivity } from '../src/auth/session.js';
import { initI18n } from '../src/i18n/index.js';

const MIN = 60_000;
let sessionReads = 0;
let absoluteAfterMs = 10 * 60 * MIN;

beforeAll(() => { initI18n('en-GB'); });
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  sessionReads = 0;
  absoluteAfterMs = 10 * 60 * MIN;
  const start = Date.now();
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    if (url === '/bff/session') {
      sessionReads += 1;
      const now = Date.now();
      const absolute = start + absoluteAfterMs;
      return Promise.resolve(new Response(JSON.stringify({
        authenticated: true, sub: 'u1', roles: [], idleSeconds: 1800,
        expiresAt: new Date(Math.min(absolute, now + 30 * MIN)).toISOString(), absoluteExpiresAt: new Date(absolute).toISOString(),
      }), { status: 200, headers: { 'content-type': 'application/json' } }));
    }
    return Promise.resolve(new Response(null, { status: 404 }));
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }

async function renderWithDraft() {
  render(<BffAuthProvider><label>Your claim<textarea defaultValue="" /></label></BffAuthProvider>);
  await advance(0);
  fireEvent.change(screen.getByLabelText('Your claim'), { target: { value: 'My draft statement' } });
}

describe('session expiry warning (BL-326)', () => {
  it('warns two minutes before the idle limit, and staying extends the session and keeps the draft', async () => {
    await renderWithDraft();
    await advance(27 * MIN);
    expect(screen.queryByRole('dialog')).toBeNull();
    await advance(1 * MIN + 1000);
    const dialog = screen.getByRole('dialog', { name: 'Your session is about to end' });
    expect(dialog).toHaveTextContent('about 2 minutes');
    vi.useRealTimers();
    await expectNoA11yViolations(document.body);
    vi.useFakeTimers({ shouldAdvanceTime: false });

    const readsBefore = sessionReads;
    fireEvent.click(screen.getByRole('button', { name: 'Stay signed in' }));
    await advance(0);
    expect(sessionReads).toBe(readsBefore + 1); // reading the session at the BFF extends it
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByLabelText('Your claim')).toHaveValue('My draft statement');
  });

  it('opens with focus on Stay signed in, so Enter keeps the session (BL-713)', async () => {
    await renderWithDraft();
    await advance(28 * MIN + 1000);
    const stay = screen.getByRole('button', { name: 'Stay signed in' });
    expect(stay).toHaveFocus();
    const readsBefore = sessionReads;
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    fireEvent.click(document.activeElement!); // a focused button's Enter activates it
    await advance(0);
    expect(sessionReads).toBe(readsBefore + 1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByLabelText('Your claim')).toHaveValue('My draft statement');
  });

  it('opens with focus on OK at the absolute limit', async () => {
    absoluteAfterMs = 20 * MIN;
    await renderWithDraft();
    await advance(18 * MIN + 1000);
    expect(screen.getByRole('button', { name: 'OK' })).toHaveFocus();
  });

  it('restarts the idle window on any request through the BFF', async () => {
    await renderWithDraft();
    await advance(20 * MIN);
    act(() => { noteSessionActivity(); });
    await advance(9 * MIN); // 29 minutes in: without the restart the warning would be showing
    expect(screen.queryByRole('dialog')).toBeNull();
    await advance(19 * MIN + 1000);
    expect(screen.getByRole('dialog', { name: 'Your session is about to end' })).toBeInTheDocument();
  });

  it('says the session cannot be extended at its absolute limit', async () => {
    absoluteAfterMs = 20 * MIN;
    await renderWithDraft();
    await advance(18 * MIN + 1000);
    const dialog = screen.getByRole('dialog', { name: 'Your session is about to end' });
    expect(dialog).toHaveTextContent('cannot be extended');
    expect(screen.queryByRole('button', { name: 'Stay signed in' })).toBeNull();
    expect(screen.getByRole('button', { name: 'OK' })).toBeInTheDocument();
  });
});
