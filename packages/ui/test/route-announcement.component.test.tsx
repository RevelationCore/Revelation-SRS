import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Link } from 'react-router-dom';
import { expect, it } from 'vitest';
import { RouteAnnouncement } from '../src/components/RouteAnnouncement.js';

it('titles and announces navigation, dynamic routes and missing pages', async () => {
  render(<MemoryRouter initialEntries={['/students']}><RouteAnnouncement titles={{ '/students': 'Students', '/students/:id': 'Student record' }} /><Link to="/students/private-id">Record</Link><Link to="/missing">Missing</Link></MemoryRouter>);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Students'));
  expect(document.title).toBe('Students – Revelation SRS');
  await userEvent.click(screen.getByRole('link', { name: 'Record' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Student record'));
  expect(document.title).toBe('Student record – Revelation SRS');
  await userEvent.click(screen.getByRole('link', { name: 'Missing' }));
  await waitFor(() => expect(document.title).toBe('Page not found – Revelation SRS'));
});
