import { useEffect, useMemo, useRef, useState } from 'react';
import { ELEMENT_DATA, type Frame } from '@atlas/core';
import { MAX_FIELD_ATOMS, particleTotals } from '@atlas/core/subatomic';
import { useStore, type LoadedFile } from '../store';
import { AxisProfile } from './AxisProfile';
import { EnvironmentControls } from './EnvironmentControls';
import { FieldStage, Legend } from './FieldStage';
import { regionFor, type Fields, type Layer, type Region, type Site, type Vec3 } from './data';
import { calculate, fieldRequest, orbitalCount, rhizoAvailable, spinFits, suggestedSpin } from './rhizo';
import './subatomic.css';

const layers = [
  ['cloud', 'Electrons'], ['potential', 'Potential'], ['deformation', 'Density change'], ['nucleus', 'Nucleus'],
] as const;

const descriptions: Record<Layer, string> = {
  cloud: 'Brighter regions contain more projected electron density. Each dot samples the cloud. Electrons have no fixed paths.',
  nucleus: 'Protons set the element. Neutrons distinguish its isotopes. The packing is illustrative, with the nucleus greatly enlarged.',
  potential: 'For a positive test charge, blue means lower energy and orange higher energy than at infinity. Force points down the potential gradient.',
  deformation: 'Molecular density minus spherical neutral atoms in the same basis. Green shows gain, pink loss. Changing the basis can reverse the sign. This map cannot measure bond strength.',
};

function useReference(region: Region | null, charge: number, mode: 'auto' | 'neutral') {
  const [result, setResult] = useState<{ region: Region; charge: number; mode: typeof mode; fields: Fields | null; reason?: string }>();
  useEffect(() => {
    if (!region?.angstrom) return;
    let worker: Worker;
    try {
      worker = new Worker(new URL('./reference.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      setResult({ region, charge, mode, fields: null });
      return;
    }
    const fail = () => {
      setResult({ region, charge, mode, fields: null });
      worker.terminate();
    };
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      if (!data) return fail();
      if (data.abstained) {
        setResult({ region, charge, mode, fields: null, reason: data.reason });
        worker.terminate();
        return;
      }
      if (data.points) setResult({ region, charge, mode, fields: data });
      if (data.grid) {
        setResult(previous => previous?.fields && previous.region === region && previous.charge === charge && previous.mode === mode
          ? { ...previous, fields: { ...previous.fields, grid: data.grid } } : previous);
        worker.terminate();
      }
    };
    worker.postMessage({ region, charge, mode });
    return () => worker.terminate();
  }, [region, charge, mode]);
  return result?.region === region && result?.charge === charge && result.mode === mode ? result : undefined;
}

function eligibility(region: Region) {
  if (!region.angstrom) return 'Fields require coordinates in ångströms.';
  if (region.isolationUnknown) return 'This trajectory has unverified boundary conditions. Rhizo requires an isolated molecule.';
  if (region.periodic) return 'This calculation requires an isolated molecule. The reference omits periodic copies.';
  if (region.cropped || region.sites.length > 96) return 'Rhizo accepts whole molecules up to 96 atoms.';
  if (region.sites.some(site => site.protons > 53)) return 'The orbital basis covers hydrogen through iodine.';
  if (orbitalCount(region) > 300) return 'Rhizo supports up to 300 STO-3G orbitals per calculation.';
  for (const [i, { at }] of region.sites.entries()) {
    if (at.some(v => Math.abs(v) > 10_000)) return 'Coordinates must be within ±10,000 Å.';
    for (let j = 0; j < i; j++) {
      const [x,y,z] = region.sites[j].at;
      if (Math.hypot(at[0]-x, at[1]-y, at[2]-z) < .25) return 'Nuclei must be at least 0.25 Å apart.';
    }
  }
  for (const axis of [0,1,2]) {
    const values = region.sites.map(s => s.at[axis]);
    if (Math.max(...values) - Math.min(...values) > 24) return 'Rhizo supports structures spanning up to 24 Å per axis.';
  }
  return null;
}

function PendingCalculation() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <>Calculating… {seconds}s · Cancel</>;
}

function Inspector({ frame }: { frame: Frame }) {
  const [index, select] = useState(() => {
    const chosen = useStore.getState().selectedAtoms[0];
    return chosen >= 0 && chosen < frame.natoms ? chosen : 0;
  });
  const focus = frame.natoms > MAX_FIELD_ATOMS ? index : 0;
  const region = useMemo(() => regionFor(frame, focus), [frame, focus]);
  const totals = useMemo(() => particleTotals(frame), [frame]);
  const [chargeInput, setCharge] = useState(String(frame.chemistry?.totalCharge ?? 0));
  const charge = chargeInput === '' ? NaN : Number(chargeInput);
  const [spin, setSpin] = useState(frame.chemistry?.spinMultiplicity ?? null);
  const electrons = (totals?.protons ?? 0) - charge;
  const assumed = suggestedSpin(region, charge, electrons);
  const multiplicity = spin ?? assumed.value;
  const calculation = useRef<HTMLElement>(null);
  const [requested, setRequested] = useState<Layer>('cloud');
  const [online, setOnline] = useState<boolean>();
  const [attempt, retry] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [solution, setSolution] = useState<Fields | null>(null);
  const [compare, setCompare] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const validCount = Number.isSafeInteger(electrons) && electrons >= 0;
  const [pin, setPin] = useState<{ from: Site; at: Vec3 }>();
  const [neutral, setNeutral] = useState(false);
  const preview = useReference(validCount ? region : null, charge, neutral ? 'neutral' : 'auto');
  const reference = preview?.fields;

  useEffect(() => {
    const controller = new AbortController();
    rhizoAvailable(controller.signal).then(setOnline, () => setOnline(false));
    return () => {
      controller.abort();
      inFlight.current?.abort();
    };
  }, [attempt]);

  if (!region || !totals) return (
    <div className="sub-empty" role="status">
      <h2>Particle counts unavailable</h2>
      <p>This frame needs identified elements, valid isotope labels and complete positions. Try a 3D XYZ structure with element symbols.</p>
    </div>
  );

  const selected = region.sites.find(s => s.index === index)!;
  const fields = !validCount ? null : solution && !compare ? solution : reference;
  const layer = !region.angstrom || fields === null ? 'nucleus'
    : requested === 'deformation' && !fields?.grid?.deformation ? 'cloud' : requested;
  const blocked = eligibility(region);
  const orbitals = orbitalCount(region);
  const invalid = !Number.isInteger(charge) || Math.abs(charge) > 8 || !spinFits(electrons, multiplicity, orbitals);
  const showProfile = !compare && solution?.calculationId && region.sites.length > 1;
  const comparable = layer === 'potential' || layer === 'cloud';

  function resetResult() {
    inFlight.current?.abort();
    setSolution(null);
    setNeutral(false);
    setCompare(false);
    setPending(false);
    setError('');
  }

  async function solve() {
    if (!region || blocked || invalid || pending) return;
    const abort = new AbortController();
    inFlight.current = abort;
    setPending(true);
    setError('');
    try {
      const result = await calculate(fieldRequest(region, charge, multiplicity), abort.signal);
      if (abort.signal.aborted) return;
      setSolution(result);
      setCompare(false);
      setRequested('deformation');
    } catch (e) {
      if (!abort.signal.aborted) setError(e instanceof Error ? e.message : 'Calculation failed.');
    } finally {
      if (!abort.signal.aborted) setPending(false);
    }
  }

  return (
    <>
      <div className="sub-main">
        <div className="sub-tabs" role="group" aria-label="Subatomic layers">
          {layers.map(([id, name]) => (
            <button key={id} type="button" aria-pressed={id === layer}
              disabled={id !== 'nucleus' && (!region.angstrom || fields === null)}
              data-needs-solve={id === 'deformation' && !solution || undefined}
              title={id === 'deformation' ? 'Electron density change from Rhizo' : name}
              onClick={() => {
                if (id === 'deformation') {
                  if (!solution) {
                    calculation.current?.scrollIntoView({ block: 'center' });
                    calculation.current?.focus({ preventScroll: true });
                    return;
                  }
                  setCompare(false);
                }
                setRequested(id);
              }}>
              {name}
            </button>
          ))}
        </div>
        <FieldStage region={region} selected={selected} select={select} fields={fields ?? null} layer={layer} pin={showProfile ? pin : undefined} />
      </div>
      <aside className="sub-panel" aria-label="Subatomic details">
        <div className="sub-selected">
          <div className="sub-symbol"><sup>{selected.massNumber}</sup>{selected.symbol}</div>
          <div>
            <strong>{ELEMENT_DATA[selected.protons].name}</strong>
            <div>Atom {index + 1} of {frame.natoms.toLocaleString()}</div>
          </div>
          <div className="sub-arrows">
            <button type="button" aria-label="Previous atom" onClick={() => select((index + frame.natoms - 1) % frame.natoms)}>‹</button>
            <button type="button" aria-label="Next atom" onClick={() => select((index + 1) % frame.natoms)}>›</button>
          </div>
        </div>
        <div className="sub-counts">
          <span><b>{selected.protons}</b>Protons</span>
          <span><b>{selected.neutrons}</b>Neutrons</span>
          <span><b>{validCount ? electrons.toLocaleString() : '—'}</b>e⁻ in frame</span>
        </div>
        <p>{selected.isotopeSource === 'explicit' ? 'Source isotope' :
          selected.isotopeSource === 'abundant' ? 'Most abundant isotope assumed' : 'Example isotope assumed'}
          {' · '}{charge === frame.chemistry?.totalCharge ? 'source charge' : charge === 0 && totals.assumedNeutral ? 'assumed neutral' : 'custom charge'}
        </p>
        <section className="sub-section">
          <div className="sub-method">
            {layer === 'nucleus' ? 'Illustration' : solution && !compare ? 'Rhizo calculation' : 'Atomic reference'}
            {layer !== 'nucleus' && fields?.grid && <span>{fields.grid.step.toFixed(2)} Å grid</span>}
          </div>
          <Legend layer={layer} />
          <p>{descriptions[layer]}</p>
          {layer !== 'nucleus' && region.cropped &&
            <p>Showing the nearest {region.sites.length} sites, including the selected atom. No periodic images.</p>}
          {layer !== 'nucleus' && fields && <div className="sub-source">{fields.method}</div>}
          {showProfile && (layer === 'deformation' || layer === 'potential') && (
            <AxisProfile key={solution.calculationId + ':' + index} selected={selected} region={region}
              fields={solution} layer={layer} charge={charge} spin={multiplicity} onPin={setPin}
              onExpired={() => { resetResult(); setError('Solved density expired. Calculate again to measure another axis.'); }} />
          )}
          {preview?.reason && !solution && <>
            <p role="status">Atomic preview paused. {preview.reason}</p>
            <button type="button" className="sub-measure" onClick={() => setNeutral(true)}>Use neutral free atoms</button>
          </>}
          {neutral && !solution && <button type="button" className="sub-measure" onClick={() => setNeutral(false)}>Return to charge fit</button>}
          {reference === null && !preview?.reason && !solution && <p role="status">The atomic reference could not be built.</p>}
        </section>
        <section className="sub-section" ref={calculation} tabIndex={-1} aria-label="Molecular fields">
          <div className="sub-method">Molecular fields
            <span>{solution ? 'SCF converged' : 'Lupine Rhizo'}</span>
          </div>
          {blocked ? <p>{blocked}</p> : (
            <>
              <div className="sub-options">
                <label>Charge (e)
                  <input type="number" min={-8} max={8} step={1} value={chargeInput} disabled={pending}
                    onChange={e => { resetResult(); setCharge(e.currentTarget.value); }} />
                </label>
                <label>Spin multiplicity
                  <select value={multiplicity} disabled={pending}
                    onChange={e => { resetResult(); setSpin(Number(e.currentTarget.value)); }}>
                    {Array.from({ length: 17 }, (_, i) => i+1).map(m =>
                      <option key={m} disabled={!spinFits(electrons, m, orbitals)}>{m}</option>)}
                  </select>
                </label>
              </div>
              {solution ? (
                <>
                  <p>Electronic + nuclear energy {solution.energyHartree?.toFixed(6)} Eₕ{solution.cached && ' · cached'}</p>
                  {comparable && reference && <button type="button" className="sub-run" onClick={() => setCompare(!compare)}>
                    {compare ? 'Show calculated fields' : 'Show atomic reference'}
                  </button>}
                  {comparable && preview?.reason && <p>Atomic preview unavailable. {preview.reason}</p>}
                  {layer === 'deformation' && <p>Minimal basis · fixed geometry. Check spin and basis before interpreting a feature.</p>}
                </>
              ) : (
                <>
                  {pending ? <p role="status">Rhizo is solving this geometry. Larger structures can take several minutes. You can keep exploring the reference.</p> :
                    online === false ? <p role="status">Rhizo is offline. Connect the field service to calculate molecular density changes.</p> :
                    <p>Send elements, positions, charge and spin to Rhizo for a fixed-geometry Hartree–Fock calculation (STO-3G).
                      {spin === null && ' ' + assumed.note + ' Check before running.'}</p>}
                  {invalid && <p role="alert">Check charge, spin and orbital capacity.</p>}
                  {error && <p role="alert">{error}</p>}
                  <button type="button" className="sub-run" aria-label={pending ? 'Cancel calculation' : undefined} disabled={!pending && (invalid || online === undefined)}
                    onClick={pending ? resetResult : online === false ? () => {
                      setOnline(undefined);
                      retry(n => n+1);
                    } : solve}>
                    {pending ? <PendingCalculation /> : online === false ? 'Check connection' : 'Calculate with Rhizo'}
                  </button>
                </>
              )}
            </>
          )}
        </section>
        <EnvironmentControls massU={region.angstrom && !region.periodic && !region.isolationUnknown && !region.cropped ? totals.protons + totals.neutrons : undefined} />
        <details className="sub-notes">
          <summary>Model and limits</summary>
          <p>All {frame.natoms.toLocaleString()} sites in the source frame contribute {totals.protons.toLocaleString()} protons and {totals.neutrons.toLocaleString()} neutrons{totals.assumedIsotopes ? ' with example isotopes' : ''}. Electron counts apply to the whole frame, including hidden atoms.</p>
          <p>The atomic reference adds spherical free-atom densities, scaled by estimated charges when available. Neutral references ignore net charge. They omit orbital sharing. Rhizo computes its own neutral atoms for the density change. Direct readings evaluate this same solved density and its Coulomb integrals. The grid potential uses an auxiliary fit, so differences include both fitting and interpolation.</p>
          <p>Rhizo uses a minimal STO-3G basis for an isolated molecule at fixed geometry. Convergence alone cannot identify a ground state. Up to 96 atoms, H–I, 300 orbitals and 24 Å per axis, subject to memory limits. Relativistic effects are omitted. Check spin, especially for radicals and metals. Weak binding and anions need care.</p>
          <p>Field slices use a nonlinear colour scale and interpolate a finite grid. Values near nuclei are poorly resolved. Density changes and potentials are not bond energies.</p>
          <a href="/datasets/subatomic/NOTICE.txt" target="_blank" rel="noreferrer">Atomic data and credits ↗</a>
        </details>
      </aside>
    </>
  );
}

export default function SubatomicView({ file, frameIndex, onClose }: { file: LoadedFile; frameIndex: number; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const frame = file.trajectory.frames[frameIndex];
  return (
    <dialog ref={dialog} className="subatomic" aria-label="Subatomic view" onCancel={onClose}
      onKeyDown={e => e.stopPropagation()}>
      <header className="sub-head">
        <button type="button" onClick={onClose} aria-label="Back to molecule">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 12H4m7-7-7 7 7 7" />
          </svg>
          Molecule
        </button>
        <h1>Subatomic</h1>
        <span>{file.name}{file.trajectory.totalFrames > 1 && ' · Frame ' + (frameIndex+1)}</span>
      </header>
      {frame ? <Inspector frame={frame} /> : <div className="sub-empty">Waiting for this frame…</div>}
    </dialog>
  );
}
