/**
 * BL-323 (pre-review A-13, A-18): a data table has a caption, and its scroll
 * area can be reached and scrolled by keyboard only when the table is wider
 * than it; a dialog never runs off the screen at high zoom.
 */
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { Dialog } from '../src/components/Dialog.js';
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../src/components/Table.js';

const rows = (caption?: string) => (
  <Table {...(caption ? { caption } : {})}>
    <TableHead><tr><TableHeaderCell>Module</TableHeaderCell><TableHeaderCell>Mark</TableHeaderCell></tr></TableHead>
    <TableBody><TableRow><TableCell>PHY101</TableCell><TableCell>64</TableCell></TableRow></TableBody>
  </Table>
);

afterEach(() => { vi.restoreAllMocks(); });

describe('tables', () => {
  it('names the table by its caption, and its scroll area is not a tab stop while the table fits', async () => {
    const { container } = render(rows('Your results'));
    expect(screen.getByRole('table', { name: 'Your results' })).toBeInTheDocument();
    expect(screen.queryByRole('region')).toBeNull();
    expect(container.querySelector('[tabindex]')).toBeNull();
    await expectNoA11yViolations(container);
  });

  it('when the table is wider than its area, the area is a named, focusable region', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(320);
    const { container } = render(rows('Your results'));
    const region = await screen.findByRole('region', { name: 'Your results (scrolls sideways)' });
    expect(region).toHaveAttribute('tabindex', '0');
    region.focus();
    expect(region).toHaveFocus();
    await expectNoA11yViolations(container);
  });
});

describe('dialogs', () => {
  it('fit the screen and scroll their own content at high zoom', () => {
    render(<Dialog open onOpenChange={() => undefined} title="New enrolment"><p>Fields</p></Dialog>);
    const dialog = screen.getByRole('dialog', { name: 'New enrolment' });
    expect(dialog.className).toContain('max-h-[calc(100dvh-2rem)]');
    expect(dialog.className).toContain('overflow-y-auto');
    expect(dialog.className).toContain('w-[calc(100%-2rem)]');
  });
});
