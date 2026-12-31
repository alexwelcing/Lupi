import { useEffect, useRef, useState } from 'react';
import { interpolate, type Fields, type Region, type Site, type Vec3 } from './data';
import { potentialExclusionRadius } from './projection';
import { axis, ExpiredCalculation, measure, profileCsv, type Axis, type Readings } from './profile';

type Quantity = 'potential' | 'deformation';
const label = (site: Site) => site.symbol + ' ' + (site.index + 1);
const distance = (p: Vec3, q: Vec3) => Math.hypot(p[0]-q[0], p[1]-q[1], p[2]-q[2]);
const format = (n: number, digits = 4) =>
  (n < 0 ? '−' : n > 0 ? '+' : '') + (Math.abs(n) < .001 && n ? Math.abs(n).toExponential(2) : Math.abs(n).toFixed(digits));

/** One auto-ranged series. Leave a break at a singular point. */
function Trace({ values, index }: { values: (number | null)[]; index: number }) {
  const valid = values.filter(v => v !== null);
  if (!valid.length) return null;
  const low = Math.min(...valid), high = Math.max(...valid);
  const x = (i: number) => 65 + i*201/(values.length-1);
  const y = (v: number) => low === high ? 35 : 60 - 50*(v-low)/(high-low);
  const path = values.map((v,i) => v == null ? '' : (values[i-1] == null ? 'M' : 'L') + x(i) + ' ' + y(v)).join(' ');
  const current = values[index];
  return (
    <svg viewBox="0 0 274 70" aria-hidden="true" className="sub-trace">
      {[high, ...(low === high ? [] : [low])].map(tick => <g key={tick}>
        <text x="0" y={y(tick)+4}>{format(tick, 3)}</text>
        <path stroke="#3a534c" d={'M65 ' + y(tick) + 'h201'} />
      </g>)}
      {low < 0 && high > 0 && <path d={'M65 ' + y(0) + 'h201'} stroke="#8ba99c" strokeDasharray="3 3" />}
      <path d={path} stroke="currentColor" strokeWidth="1.8" fill="none" />
      <path d={'M' + x(index) + ' 5v60'} stroke="white" opacity=".7"/>
      {current !== null && <circle cx={x(index)} cy={y(current)} r="4" fill="white" stroke="#11201c" />}
    </svg>
  );
}

interface Props {
  selected: Site;
  region: Region;
  fields: Fields;
  layer: Quantity;
  charge: number;
  spin: number;
  onPin: (pin?: { from: Site; at: Vec3 }) => void;
  onExpired: () => void;
}

// Share a completed batch across tabs and atom selections in this inspector.
// Entries become collectible with the solution. Never persist the handle.
const cache = new WeakMap<Fields, Map<string, Readings>>();

export function AxisProfile({ selected, region, fields, layer, charge, spin, onPin, onExpired }: Props) {
  const [pair, setPair] = useState<Axis>();
  const [cursor, setCursor] = useState(0);
  const [data, setData] = useState<Readings>();
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const candidates = region.sites.filter(s => s !== selected)
    .sort((a,b) => distance(a.at,selected.at) - distance(b.at,selected.at));

  useEffect(() => () => { request.current?.abort(); onPin(); }, [onPin]);
  useEffect(() => {
    onPin(pair ? { from: pair.from, at: pair.probes[cursor] } : undefined);
  }, [pair, cursor, onPin]);

  async function load(from: Site) {
    if (!fields.calculationId) return;
    request.current?.abort();
    const next = axis(from, selected);
    setPair(next);
    setCursor(pair ? cursor : next.midpoint);
    setError('');
    const key = from.index + '/' + selected.index;
    const profiles = cache.get(fields) ?? new Map<string, Readings>();
    const existing = profiles.get(key);
    setData(existing);
    if (existing) return;
    const abort = new AbortController();
    request.current = abort;
    try {
      const readings = await measure(fields, next.probes, abort.signal);
      if (abort.signal.aborted) return;
      profiles.set(key, readings);
      cache.set(fields, profiles);
      setData(readings);
    } catch (e) {
      if (abort.signal.aborted) return;
      if (e instanceof ExpiredCalculation) onExpired();
      else if (e instanceof Error && e.name === 'TimeoutError') setError('Measurement exceeded the 30 s hosted limit.');
      else setError(e instanceof Error ? e.message : 'Measurement unavailable.');
    }
  }

  if (!pair) return (
    <button type="button" className="sub-measure" onClick={() => load(candidates[0])}>
      Measure axis · {label(candidates[0])} → {label(selected)}
    </button>
  );

  function download() {
    const csv = profileCsv(pair!, data!, fields.method, charge, spin);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = 'lupi-axis-' + (pair!.from.index+1) + '-' + (selected.index+1) + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  const beyond = cursor >= pair.exterior;
  const start = beyond ? pair.exterior : 0;
  const end = beyond ? pair.probes.length : pair.exterior;
  const position = beyond ? pair.outside[cursor-start].toFixed(1) + ' Å beyond ' + label(selected)
    : Math.round(100*pair.between[cursor]) + '% · ' + (pair.length*pair.between[cursor]).toFixed(3) + ' Å from ' + label(pair.from);
  const point = pair.probes[cursor];
  const unit = layer === 'potential' ? ' V' : ' e/Å³';
  const grid = fields.grid!;
  const near = layer === 'potential' && region.sites.some(s => distance(s.at, point) <= potentialExclusionRadius(grid.step));
  const estimate = interpolate(grid, grid[layer]!, ...point);
  const value = data?.[layer][cursor];
  return (
    <section className="sub-profile" aria-label="Direct axis profile">
      <div className="sub-method">
        <select aria-label="Measure from atom" value={pair.from.index}
          onChange={e => load(candidates.find(s => s.index === Number(e.target.value))!)}>
          {candidates.map(s => <option key={s.index} value={s.index}>{label(s)}</option>)}
        </select>
        → {label(selected)} <span>{pair.length.toFixed(3)} Å</span>
        <button type="button" aria-label={data || error ? 'Close profile' : 'Cancel profile'}
          onClick={() => { request.current?.abort(); setPair(undefined); }}>×</button>
      </div>
      {error ? <p role="alert">{error} <button type="button" onClick={() => load(pair.from)}>Retry</button></p> :
        !data ? <p role="status">Evaluating the solved density…</p> : <>
          <div className="sub-range">
            <button type="button" aria-pressed={!beyond} onClick={() => setCursor(pair.midpoint)}>Between</button>
            <button type="button" aria-pressed={beyond} onClick={() => setCursor(pair.exterior+8)}>Beyond {label(selected)}</button>
          </div>
          <Trace values={data[layer].slice(start,end)} index={cursor-start} />
          <input type="range" min={start} max={end-1} step="1" value={cursor} aria-label="Probe position"
            aria-valuetext={position} onChange={e => setCursor(e.target.valueAsNumber)} />
          <div>{position}</div>
          <output aria-label="Direct reading">{value == null ? 'Singular at nucleus' : format(value) + unit}</output>
          <div>Grid {near ? 'unresolved near nucleus' : !Number.isFinite(estimate) ? 'out of range' : '≈ ' + format(estimate) + unit}</div>
          {!near && value != null && value * estimate < 0 && <strong>Grid and direct signs differ</strong>}
          <div className="sub-method">
            <span>Direct · auto range</span>
            <button type="button" onClick={download} title="Both ranges and properties at full precision">Save CSV ↓</button>
          </div>
        </>}
    </section>
  );
}
