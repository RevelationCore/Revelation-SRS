import { useEffect, useRef } from 'react';

/**
 * BL-514 (WCAG 2.4.3, delegate AT testing F-06): when an inline edit,
 * decision or submit replaces the control the user was on, focus moves to
 * what replaced it, never to the page body. Call with the state that swaps
 * the content (editing, the proposal being decided, a submitted flag) and a
 * function that finds the element to focus in the new state: the first
 * field of a form that opened, the button that reopens it, or the result
 * that was announced. Nothing moves on the first render, so arriving on a
 * page leaves focus where routing put it (RouteAnnouncement).
 *
 * A heading or message used as a target needs tabIndex={-1}.
 */
export function useFocusAfterChange(key: unknown, target: () => HTMLElement | null | undefined): void {
  const first = useRef(true);
  const find = useRef(target);
  find.current = target;
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    find.current()?.focus();
  }, [key]);
}
