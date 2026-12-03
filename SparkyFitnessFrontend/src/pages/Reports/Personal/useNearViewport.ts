import { useEffect, useRef, useState } from 'react';

/**
 * True while the element is on screen or within `marginPx` of it. The tab
 * can hold a hundred charts; only the ones near the viewport are drawn.
 */
export const useNearViewport = <T extends Element>(marginPx = 900) => {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry) setNear(entry.isIntersecting);
      },
      { rootMargin: `${marginPx}px 0px` }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [marginPx]);

  return [ref, near] as const;
};
