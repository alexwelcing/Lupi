import { attachInkImage } from './inkImages';

/** The static page can supply a blob URL before hydration. Only the shared
 * drawing observer writes src, including the native SVG fallback. */
export function InkImage({ id, size, className, eager }: {
  id: string; size: number; className?: string; eager?: boolean;
}) {
  return <img key={id + (eager ? '!' : '')} ref={attachInkImage} data-ink-id={id} suppressHydrationWarning alt="" className={className}
    width={size} height={size} loading={eager ? 'eager' : 'lazy'} decoding="async" />;
}
