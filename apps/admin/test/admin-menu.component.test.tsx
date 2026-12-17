/**
 * BL-316 (pre-review A-03; delegate audit 2026-11-28, 1.4.10 Reflow): below
 * 768 CSS px, as at 320 px or 400% zoom, the admin navigation is not a fixed
 * column beside the content but a modal side sheet opened from the top bar.
 * Focus moves into it and stays there, Escape closes it and focus returns to
 * "Open menu", and following a link closes it.
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';

import { server } from '../../../test/msw-server.mjs';
import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { Layout } from '../src/components/Layout.js';

import { renderWithProviders } from './render.js';

const renderLayout = () => renderWithProviders(
  <Routes>
    <Route path="/dashboard" element={<Layout><h1>Dashboard page</h1></Layout>} />
    <Route path="/students" element={<Layout><h1>Students page</h1></Layout>} />
  </Routes>,
  { route: '/dashboard', roles: ['registry-administrator'] },
);

beforeEach(() => {
  server.use(http.get('*/api/v1/case-deadlines/attention-count', () => HttpResponse.json({ count: 0, missed: 0 })));
});

describe('admin navigation on a narrow screen (BL-316)', () => {
  it('keeps the content full width: the sidebar only shows from 768 px, and the content is offset only then', async () => {
    renderLayout();
    await screen.findByRole('heading', { name: 'Dashboard page' });
    const main = document.getElementById('main-content')!;
    expect(main.parentElement!.className).toMatch(/(^|\s)md:ml-56(\s|$)/);
    expect(main.parentElement!.className).not.toMatch(/(^|\s)ml-56(\s|$)/);
    const sidebar = document.querySelector('aside')!;
    expect(sidebar.className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(sidebar.className).toMatch(/(^|\s)md:flex(\s|$)/);
  });

  it('opens a modal menu that holds focus, closes on Escape and returns focus to its button', async () => {
    renderLayout();
    const open = await screen.findByRole('button', { name: 'Open menu' });
    await userEvent.click(open);
    const sheet = await screen.findByRole('dialog', { name: 'Revelation SRS' });
    expect(open).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(sheet).toContainElement(document.activeElement as HTMLElement));
    expect(screen.queryByRole('heading', { name: 'Dashboard page' })).toBeNull();
    for (let i = 0; i < 15; i += 1) {
      await userEvent.tab();
      expect(sheet).toContainElement(document.activeElement as HTMLElement);
    }
    await expectNoA11yViolations(sheet);

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(open).toHaveFocus();
  });

  it('closes when a link in it is followed', async () => {
    renderLayout();
    await userEvent.click(await screen.findByRole('button', { name: 'Open menu' }));
    const sheet = await screen.findByRole('dialog', { name: 'Revelation SRS' });
    const students = [...sheet.querySelectorAll('a')].find((a) => a.textContent?.trim() === 'Students');
    expect(students).toBeDefined();
    await userEvent.click(students!);
    await screen.findByRole('heading', { name: 'Students page' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
