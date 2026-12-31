import { memo, useState } from 'react';
import { idealGasReference, maxwellBoltzmann } from './idealGas';
import './environment.css';

const DEFAULT_K = 300;
const DEFAULT_BAR = 1;
const MIN_K = 100;
const MAX_K = 1000;

/** Isometric cube with a fixed scale in nm. The largest edge is 8.84 nm at 1000 K, 0.2 bar. */
function GasVolume({ edgeNm }: { edgeNm: number }) {
  return (
    <svg aria-hidden="true" width="68" height="68" viewBox="-10 -10 20 20">
      <g transform={`scale(${edgeNm})`} stroke="currentColor" strokeLinejoin="round">
        <path d="M0 -1 .866 -.5V.5L0 1 -.866 .5V-.5Z" fill="currentColor" fillOpacity=".08" vectorEffect="non-scaling-stroke" />
        <path d="M-.866 -.5 0 0 .866 -.5M0 0V1" fill="none" vectorEffect="non-scaling-stroke" />
        <path d="M-.866 .5 0 0 .866 .5M0 0V-1" fill="none" strokeDasharray="2 2" opacity=".45" vectorEffect="non-scaling-stroke" />
      </g>
      <circle r=".64" fill="currentColor" />
    </svg>
  );
}

/** Round each axis up to two significant digits, leaving room for the peak. */
function axisLimit(value: number) {
  const tick = 10 ** (Math.floor(Math.log10(value)) - 1);
  return Math.ceil(value / tick) * tick;
}

/** Hold both axes fixed for this mass while temperature and pressure change. */
const SpeedDistribution = memo(function SpeedDistribution({ temperatureK, massU }: {
  temperatureK: number;
  massU: number;
}) {
  const cold = maxwellBoltzmann(MIN_K, massU);
  const maxDensity = axisLimit(cold.density(cold.mostProbable));
  const maxSpeed = axisLimit(3 * maxwellBoltzmann(MAX_K, massU).mostProbable);
  const { mostProbable, density } = maxwellBoltzmann(temperatureK, massU);
  const y = (v: number) => 60 - 54 * density(v) / maxDensity;
  const peakX = 240 * mostProbable / maxSpeed;
  const peakY = y(mostProbable);
  const curve = Array.from({ length: 121 }, (_, i) =>
    `${2 * i},${y(maxSpeed * i / 120).toFixed(2)}`
  ).join(' ');
  const peakLabel = `${Number(mostProbable.toPrecision(3))} m/s`;

  return (
    <div className="lupi-gas__speed">
      <div><strong>Maxwell–Boltzmann</strong><span>Nominal {massU} u</span></div>
      <svg viewBox="0 0 240 80" role="img"
        aria-label={`Speed probability density at ${temperatureK} K, peaking at ${peakLabel}`}>
        <path d="M0 6V60H240" stroke="currentColor" opacity=".5" fill="none" />
        <path d="M0 6H240M0 33H240M120 6V60" strokeDasharray="2 3" stroke="currentColor" opacity=".22" />
        <polygon points={`0,60 ${curve} 240,60`} fill="var(--gas-mint)" fillOpacity=".12" />
        <polyline points={curve} fill="none" stroke="var(--gas-mint)" strokeWidth="1.5" />
        <line x1={peakX} x2={peakX} y1={peakY} y2="60" stroke="#ffcf92" strokeDasharray="2 2" />
        <circle cx={peakX} cy={peakY} r="3" fill="#ffcf92" />
        <text x="240" y="19" textAnchor="end">Probability density 0–{Number(maxDensity.toPrecision(2))} s/m</text>
        <text y="74">0</text>
        <text x="120" y="74" textAnchor="middle">{Number((maxSpeed / 2).toPrecision(3))}</text>
        <text x="240" y="74" textAnchor="end">{Number(maxSpeed.toPrecision(3))} m/s</text>
      </svg>
      <div>
        Most probable speed
        <output aria-label="Most probable speed">{peakLabel}</output>
      </div>
    </div>
  );
});

/** Local state keeps these reference calculations separate from trajectories and Play's Heat effect. */
export function EnvironmentControls({ massU }: { massU?: number }) {
  const [temperatureK, setTemperatureK] = useState(DEFAULT_K);
  const [pressureBar, setPressureBar] = useState(DEFAULT_BAR);
  const { thermalScaleEv, cubeEdgeNm } = idealGasReference(temperatureK, pressureBar);

  return (
    <details className="lupi-gas">
      <summary>
        Environment
        <span>{temperatureK} K · {pressureBar} bar</span>
      </summary>
      <div className="lupi-gas__heading">
        Ideal gas only
        <button type="button" onClick={() => { setTemperatureK(DEFAULT_K); setPressureBar(DEFAULT_BAR); }}>
          Reset
        </button>
      </div>
      <p className="lupi-gas__note">The geometry and electronic state stay fixed.</p>
      <label>
        Temperature
        <input
          type="range" className="amped-ui-slider" aria-label="Temperature" aria-valuetext={`${temperatureK} K`}
          min={MIN_K} max={MAX_K} step={1} value={temperatureK}
          onChange={event => setTemperatureK(event.currentTarget.valueAsNumber)}
        />
        <span>{temperatureK} K</span>
      </label>
      <label>
        Pressure
        <input
          type="range" className="amped-ui-slider" aria-label="Pressure" aria-valuetext={`${pressureBar} bar`}
          min={0.2} max={8} step={0.1} value={pressureBar}
          onChange={event => setPressureBar(event.currentTarget.valueAsNumber)}
        />
        <span>{pressureBar} bar</span>
      </label>
      {massU !== undefined && Number.isFinite(massU) && massU > 0 &&
        <SpeedDistribution temperatureK={temperatureK} massU={massU} />}
      <div className="lupi-gas__result">
        <GasVolume edgeNm={cubeEdgeNm} />
        <span>Thermal scale k<sub>B</sub>T</span>
        <output aria-label="Thermal scale">{(thermalScaleEv * 1000).toFixed(2)} meV</output>
        <span>Cube edge</span>
        <output aria-label="Cube edge">{cubeEdgeNm.toFixed(2)} nm</output>
      </div>
      <p>The cube holds one gas particle on average.{massU !== undefined && ' The speed curve treats the whole frame as one particle.'}</p>
    </details>
  );
}
