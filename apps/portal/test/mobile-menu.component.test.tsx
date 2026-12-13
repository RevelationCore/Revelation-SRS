/**
 * BL-321 (pre-review A-09; AT testing 2026-11-28): the phone menu is a modal
 * side sheet. Focus moves into it and cannot leave it, Escape closes it, the
 * page behind is hidden from assistive technology, and focus returns to
 * "Open menu".
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';

import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { Layout } from '../src/components/Layout.js';

import { renderWithProviders } from './render.js';

const renderLayout = () => renderWithProviders(
  <Routes><Route element={<Layout />}><Route path="/dashboard" element={<h1>Dashboard page</h1>} /></Route></Routes>,
  { route: '/dashboard' },
);

describe('portal mobile menu', () => {
  it('is a modal dialog that holds focus, closes on Escape and returns focus to its button', async () => {
    renderLayout();
    const open = await screen.findByRole('button', { name: 'Open menu' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(open);

    const sheet = await screen.findByRole('dialog', { name: 'Revelation SRS' });
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(open).toHaveAttribute('aria-controls', sheet.id);
    await waitFor(() => expect(sheet).toContainElement(document.activeElement as HTMLElement));
    // The page behind is hidden from assistive technology while the sheet is open.
    expect(screen.queryByRole('heading', { name: 'Dashboard page' })).toBeNull();

    // Tab never leaves the sheet.
    for (let i = 0; i < 25; i += 1) {
      await userEvent.tab();
      expect(sheet).toContainElement(document.activeElement as HTMLElement);
    }
    await expectNoA11yViolations(sheet);

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(open).toHaveFocus();
    expect(screen.getByRole('heading', { name: 'Dashboard page' })).toBeVisible();
  });

  it('closes when a link in it is followed', async () => {
    renderLayout();
    await userEvent.click(await screen.findByRole('button', { name: 'Open menu' }));
    const sheet = await screen.findByRole('dialog', { name: 'Revelation SRS' });
    const links = sheet.querySelectorAll('a');
    expect(links.length).toBeGreaterThan(1);
    await userEvent.click(links[0]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
