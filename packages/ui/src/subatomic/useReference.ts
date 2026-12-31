import { useEffect, useMemo, useState } from 'react';
import type { Fields, Region } from './data';
import type { ReferenceRequest } from './reference.worker';

/** One cloud and at most one completed potential grid per input. Release
 * the worker and its radial tables between requests, even on Electrons. */
export function useReference(region: Region | null, charge: number, mode: 'auto' | 'neutral', needsPotential: boolean) {
  const input = useMemo(() => region?.angstrom ? { region, charge, mode } : null, [region, charge, mode]);
  const [result, setResult] = useState<{
    input: typeof input; fields: Fields | null; reason?: string; potentialFailed?: boolean;
  }>();
  const current = result?.input === input ? result : undefined;
  const fields = current?.fields;
  const task = !current ? 'cloud'
    : needsPotential && fields && !fields.grid && !current.potentialFailed ? 'potential' : null;

  useEffect(() => {
    if (!input || !task) return;
    let worker: Worker | undefined;
    function stop() {
      worker?.terminate();
      worker = undefined;
    }
    function fail(reason?: string) {
      stop();
      setResult(fields ? { input, fields, potentialFailed: true } : { input, fields: null, reason });
    }
    try {
      worker = new Worker(new URL('./reference.worker.ts', import.meta.url), { type: 'module' });
      worker.onerror = () => { if (worker) fail(); };
      worker.onmessage = ({ data }) => {
        if (!worker) return;
        if (fields && data?.grid) setResult({ input, fields: { ...fields, grid: data.grid } });
        else if (!fields && data?.points) setResult({ input, fields: data });
        else return fail(data?.reason);
        stop();
      };
      worker.postMessage({ ...input, task } satisfies ReferenceRequest);
    } catch {
      fail();
    }
    return stop;
  }, [input, task, fields]);
  return current;
}
