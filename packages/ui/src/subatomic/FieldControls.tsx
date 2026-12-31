import { useLayoutEffect, useRef } from 'react';
import { mountFieldPanel, type FieldControlsProps } from './fieldPanel';

export function FieldControls(props: FieldControlsProps) {
  const host = useRef<HTMLDivElement>(null);
  const panel = useRef<ReturnType<typeof mountFieldPanel> | null>(null);
  useLayoutEffect(() => {
    const controls = mountFieldPanel(host.current!);
    panel.current = controls;
    return () => {
      panel.current = null;
      controls.dispose();
    };
  }, []);
  useLayoutEffect(() => panel.current?.update(props), [props]);
  return <div ref={host} />;
}
