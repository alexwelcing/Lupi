import { useEffect, useRef, useState } from 'react';

/** Start work a little before a section scrolls into view. Keep it ready on return. */
export function useNearViewport<T extends HTMLElement>(rootMargin = '240px') {
  const ref = useRef<T>(null);
  const [ready, setReady] = useState(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    const element = ref.current;
    if (ready || !element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect();
        setReady(true);
      }
    }, { rootMargin });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ready, rootMargin]);

  return [ref, ready] as const;
}
