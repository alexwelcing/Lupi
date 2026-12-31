import { ELEMENT_DATA, type Frame } from '@atlas/core';
import type { Site } from './data';

export function AtomSummary({ frame, selected, select, electrons, charge }: {
  frame: Frame; selected: Site; select: (index: number) => void; electrons: number; charge: number;
}) {
  const index = selected.index;
  const validCount = Number.isSafeInteger(electrons) && electrons >= 0;
  return (
    <>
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
          {' · '}{charge === frame.chemistry?.totalCharge ? 'source charge' : charge === 0 && frame.chemistry?.totalCharge == null ? 'assumed neutral' : 'custom charge'}
        </p>
    </>
  );
}
