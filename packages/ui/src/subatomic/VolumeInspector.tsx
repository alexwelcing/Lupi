import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Frame } from '@atlas/core';
import { useStore } from '../store';
import { AtomSummary } from './AtomSummary';
import { EnvironmentControls } from './EnvironmentControls';
import { FieldStage, Legend } from './FieldStage';
import type { Fields, Vec3 } from './data';
import { snapshot, volumeRegion, type Reading, type Section, type SectionPlane, type VolumeInfo, type VolumeReply, type VolumeRequest } from './volume';

const layers = [
  ['cloud', 'Electrons'], ['potential', 'Potential'], ['density', 'Density'], ['nucleus', 'Nucleus'],
] as const;
const empty = new Float32Array();
const fmt = (value: number) => Number(value.toPrecision(5)).toString();

export function VolumeInspector({ frame }: { frame: Frame }) {
  const worker = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const sectionId = useRef(0);
  const lastPlane = useRef<{ key: string; promise: Promise<Section | null> } | null>(null);
  const [detail, setDetail] = useState(false);
  const refine = useCallback((plane: SectionPlane) => {
    const job = worker.current;
    if (!job) return Promise.resolve(null);
    const key = JSON.stringify(plane);
    if (lastPlane.current?.key === key) return lastPlane.current.promise;
    const promise = new Promise<Section | null>(resolve => {
      const id = ++sectionId.current;
      const receive = ({ data }: MessageEvent<VolumeReply>) => {
        if (data.kind !== 'section' || data.id !== id) return;
        job.removeEventListener('message', receive);
        resolve(data.section);
      };
      job.addEventListener('message', receive);
      job.postMessage({ kind: 'section', plane, id } satisfies VolumeRequest);
    });
    lastPlane.current = { key, promise };
    return promise;
  }, []);
  const [result, setResult] = useState<{ frame: Frame; info: VolumeInfo }>();
  const [error, setError] = useState('');
  const [reading, setReading] = useState<Reading>();
  const [layer, setLayer] = useState<typeof layers[number][0]>('cloud');
  const [focus, setFocus] = useState(() => useStore.getState().selectedAtoms[0]);
  const select = useCallback((index: number) => {
    sequence.current++;
    setFocus(index);
    setReading(undefined);
  }, []);
  const inspect = useCallback((at: Vec3) => {
    setReading(undefined);
    const message: VolumeRequest = { kind: 'probe', at, id: ++sequence.current };
    worker.current?.postMessage(message);
  }, []);
  useEffect(() => {
    lastPlane.current = null;
    setError('');
    setReading(undefined);
    const fail = () => setError('The full field could not be built on this device.');
    let job: Worker;
    try {
      const source = snapshot(frame);
      if (!source) {
        setError('This frame needs known element identities, coordinates in Å and valid isotope columns.');
        return;
      }
      job = new Worker(new URL('./volume.worker.ts', import.meta.url), { type: 'module' });
      worker.current = job;
      job.onerror = fail;
      job.onmessage = ({ data }: MessageEvent<VolumeReply>) => {
        if (worker.current !== job) return;
        if (data.kind === 'error') setError(data.message);
        if (data.kind === 'volume') setResult({ frame, info: data.info });
        if (data.kind === 'reading' && data.id === sequence.current) setReading(data.reading);
      };
      const message: VolumeRequest = { kind: 'build', frame: source };
      const transfer = [source.positions.buffer, source.types.buffer];
      if (source.isotope) transfer.push(source.isotope.buffer);
      job.postMessage(message, transfer);
    } catch {
      worker.current?.terminate();
      worker.current = null;
      fail();
      return;
    }
    return () => { worker.current = null; job.terminate(); };
  }, [frame]);

  const info = result?.frame === frame ? result.info : undefined;
  const index = focus >= 0 && focus < frame.natoms ? focus : info?.middle ?? 0;
  const region = useMemo(() => info && volumeRegion(frame, info.grid, index), [frame, info, index]);
  const fields = useMemo<Fields | null>(() => info ? {
    grid: info.grid, method: 'Neutral free atoms', points: empty,
  } : null, [info]);
  if (error || region === null) return <div className="sub-empty" role="alert">{error || 'Invalid atom identity.'}</div>;
  if (!info || !region) return <div className="sub-empty" role="status">Building fields for all {frame.natoms.toLocaleString()} atoms…</div>;
  const { grid, totals } = info;
  const selected = region.sites[0];
  const sliced = layer === 'potential' || layer === 'density';
  return (
    <>
      <div className="sub-main">
        <div className="sub-tabs" role="group" aria-label="Subatomic layers">
          {layers.map(([id, name]) => <button type="button" key={id} aria-pressed={id === layer}
            onClick={() => setLayer(id)}>{name}</button>)}
        </div>
        <FieldStage region={region} selected={selected} select={select} fields={fields}
          layer={layer} inspect={inspect} measurement={reading?.at} refine={sliced && detail ? refine : undefined} />
      </div>
      <aside className="sub-panel sub-volume-panel" aria-label="Subatomic details">
        <AtomSummary frame={frame} selected={selected} select={select} electrons={totals.electrons} charge={totals.charge} />
        <form className="sub-jump" onSubmit={event => {
          event.preventDefault();
          const row = Number(new FormData(event.currentTarget).get('row'));
          if (Number.isInteger(row) && row > 0 && row <= frame.natoms) select(row-1);
        }}>
          <label>Atom <input key={index} name="row" type="number" min="1" max={frame.natoms} defaultValue={index+1} required /></label>
          <button type="submit">Go</button>
          <button type="button" onClick={() => select(info.middle)}>Center atom</button>
        </form>
        <section className="sub-section">
          <div className="sub-method">Whole frame<span>{grid.atomCount.toLocaleString()} atoms</span></div>
          {layer === 'nucleus' ? <>
            <Legend layer="nucleus" />
            <p>Nucleon positions and sizes are illustrative.</p>
          </> : <>
            {sliced && <Legend layer={layer} volume />}
            {sliced && <button className="sub-measure" type="button" aria-pressed={detail}
              onClick={() => { sequence.current++; setReading(undefined); setDetail(value => !value); }}>
              {detail ? 'Show whole frame' : 'Resolve around ' + selected.symbol + ' ' + (index+1)}
            </button>}
            <p>{layer === 'cloud' ? 'Brightness follows the projected electron density. The ring marks the selected atom.'
              : 'The section passes through the selected atom. Tap anywhere to evaluate the unsmoothed atomic model there.'}</p>
            <div className="sub-source">Neutral free atoms · {sliced && detail ? 'atomic detail' : fmt(grid.step) + ' Å grid'}</div>
            <p>All atoms, including hidden sites. No charge transfer{totals.charge !== 0 && ' or net charge'}.
              {region.periodic && ' Periodic copies omitted.'}{region.isolationUnknown && ' Boundary conditions unknown.'}</p>
            {sliced && reading && <section className="sub-profile" aria-label="Direct measurement">
              <div className="sub-method">Direct reading<button aria-label="Clear measurement" type="button"
                onClick={() => setReading(undefined)}>×</button></div>
              <div>{reading.at.map(n => n.toFixed(3)).join(', ')} Å</div>
              <output>{layer === 'density' ? fmt(reading.density) + ' e/Å³' :
                Number.isFinite(reading.potential) ? fmt(reading.potential) + ' V' : 'Singular at nucleus'}</output>
              <button type="button" onClick={() => select(reading.nearest)}>Go to nearest atom · {(reading.nearest+1).toLocaleString()}</button>
            </section>}
          </>}
        </section>
        <EnvironmentControls massU={!region.periodic && !region.isolationUnknown ? totals.protons + totals.neutrons : undefined} />
        <details className="sub-notes">
          <summary>Model and limits</summary>
          <p>The grid contains {grid.shape.join(' × ')} samples. Numerical smoothing has a width σ of {fmt(grid.smoothingSigma)} Å per axis. The overview preserves the integrated density and screened potential. It smooths atomic peaks.</p>
          <p>Direct measurements sum spherical free-atom profiles at the selected coordinates. Screening and density vanish beyond 16 Å in this model. Potential is in volts relative to infinity. These fields cannot establish bond strength or molecular redistribution.</p>
          <p>Rhizo’s Hartree–Fock density change is available for eligible isolated small molecules. All fields here stay on this device.</p>
          <a href="/datasets/subatomic/NOTICE.txt" target="_blank" rel="noreferrer">Atomic data and credits ↗</a>
        </details>
      </aside>
    </>
  );
}
