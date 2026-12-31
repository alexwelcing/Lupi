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

  // A keyboard or scripted activation can precede the intersection callback.
  return [ref, ready, setReady] as const;
}
