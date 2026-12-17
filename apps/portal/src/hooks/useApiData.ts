import { useEffect, useState } from 'react';

import { ApiError } from '../api/client.js';

interface ApiDataState<T> {
  data:    T | null;
  loading: boolean;
  error:   string | null;
}

/**
 * Fetches data from a parameterised API call.
 * Re-runs whenever `fetch` identity changes, so callers should memoize or
 * keep the function stable (e.g. pass an arrow function bound to constant args).
 *
 * Pass `null` as `fetch` to skip the request (e.g. while personId is loading).
 */
export function useApiData<T>(
  fetch: (() => Promise<T>) | null,
): ApiDataState<T> {
  // State records which fetch it settled for, so the render in which `fetch`
  // changes is already "loading" (no flash of stale data or an empty state).
  const [state, setState] = useState<{ for: (() => Promise<T>) | null; data: T | null; error: string | null }>(
    { for: null, data: null, error: null },
  );

  useEffect(() => {
    if (!fetch) return;
    let cancelled = false;
    fetch()
      .then((result) => { if (!cancelled) setState({ for: fetch, data: result, error: null }); })
      .catch((e: unknown) => {
        if (cancelled) return;
        setState({ for: fetch, data: null, error: e instanceof ApiError ? (e.detail ?? e.message) : 'Failed to load data.' });
      });
    return () => { cancelled = true; };
  }, [fetch]);

  if (!fetch) return { data: null, loading: false, error: null };
  if (state.for !== fetch) return { data: null, loading: true, error: null };
  return { data: state.data, loading: false, error: state.error };
}
