'use client';

import { useEffect, useRef } from 'react';

export function useVisibleRefresh(id: string | null, refresh: (id: string, isCurrent: () => boolean) => Promise<void>, immediate = true) {
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; }, [refresh]);
  useEffect(() => {
    if (!id) return;
    let current = true;
    let pending = false;
    const update = () => {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      void latest.current(id, () => current).finally(() => { pending = false; });
    };
    if (immediate) update();
    const timer = window.setInterval(update, 4000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [id, immediate]);
}
