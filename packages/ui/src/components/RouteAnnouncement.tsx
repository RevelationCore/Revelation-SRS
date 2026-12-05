import { useEffect, useState } from 'react';
import { matchRoutes, useLocation } from 'react-router-dom';

/** Keep navigation discoverable even while a lazy page is loading. */
export function RouteAnnouncement({ titles }: { titles: Record<string, string> }) {
  const location = useLocation();
  const matches = matchRoutes(Object.entries(titles).map(([path, title]) => ({ path, title })), location);
  const title = matches?.at(-1)?.route.title ?? 'Page not found';
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    document.title = `${title} – Revelation SRS`;
    setAnnouncement('');
    const timer = setTimeout(() => setAnnouncement(title), 0);
    return () => clearTimeout(timer);
  }, [location.pathname, title]);
  return <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>;
}
