import { type HTMLAttributes, type ReactNode, type TableHTMLAttributes, useEffect, useRef, useState } from 'react';

interface TableProps extends TableHTMLAttributes<HTMLTableElement> {
  /** What the table lists (WCAG 1.3.1): its accessible name, and the name of its scroll area. */
  caption?: string;
  /** Show the caption; by default it is read by screen readers only, as the page heading usually says the same. */
  captionVisible?: boolean;
}

/**
 * A data table in a horizontal scroll area. When the table is wider than the
 * area, the area becomes a focusable, named region so a keyboard user can
 * scroll it (WCAG 2.1.1); otherwise it stays out of the tab order.
 */
export function Table({ className = '', caption, captionVisible = false, children, ...rest }: TableProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setOverflows(el.scrollWidth > el.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={scroller}
      className="overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-600"
      {...(overflows ? { tabIndex: 0, role: 'region', 'aria-label': caption ? `${caption} (scrolls sideways)` : 'Table (scrolls sideways)' } : {})}
    >
      <table className={`min-w-full divide-y divide-neutral-200 ${className}`} {...rest}>
        {caption && <caption className={captionVisible ? 'mb-2 text-left text-sm font-medium text-neutral-700' : 'sr-only'}>{caption}</caption>}
        {children}
      </table>
    </div>
  );
}

export function TableHead({ children }: { children: ReactNode }) {
  return <thead className="bg-neutral-50">{children}</thead>;
}

export function TableHeaderCell({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <th
      scope="col"
      className={`px-4 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-neutral-500 ${className}`}
    >
      {children}
    </th>
  );
}

export function TableBody({ children }: { children: ReactNode }) {
  return <tbody className="divide-y divide-neutral-100 bg-white">{children}</tbody>;
}

export function TableRow({ className = '', children, ...rest }: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr className={`hover:bg-neutral-50 ${className}`} {...rest}>
      {children}
    </tr>
  );
}

export function TableCell({ className = '', children }: { className?: string; children: ReactNode }) {
  return <td className={`px-4 py-3 text-sm text-neutral-700 ${className}`}>{children}</td>;
}

export function TableEmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-10 text-center text-sm text-neutral-500">
        {children}
      </td>
    </tr>
  );
}
