import { useState, type ComponentType } from 'react';
import { OMOL_PICKS } from './omolShelf.data';
import { omolPickHref } from './omolPicks';
import { ALL_EXAMPLES, publicAssetUrl } from './shared';
import './research-samples.css';

const offEquilibrium = OMOL_PICKS.find((pick) => pick.id === 'omol25_nv_1008')!;

function galleryFile(id: string) {
  const example = ALL_EXAMPLES.find((item) => item.id === id)!;
  return { file: publicAssetUrl(example.file), open: `/?sim=${id}`, atoms: example.atoms };
}

// Each source-cleared case declares its units and optional illustration.
// A missing image must never inherit a different experiment's chart.
type ResearchSample = {
  label: string;
  title: string;
  format: string;
  atoms: number | string;
  units: string;
  note: string;
  credit: string;
  source: string;
  open: string;
  file: string;
  image?: string;
  figure?: ComponentType;
};

const samples: ResearchSample[] = [
  {
    ...galleryFile('z1_science_path_27'),
    label: 'Lithium',
    title: 'Lithium migration',
    units: 'Å',
    format: 'ExtXYZ · 16.7 kB',
    figure: EnergyProfile,
    note: 'Follow five images along a reaction path. Open the viewer for the energy comparison. The file contains the geometries only.',
    credit: 'Lupine Z1 · Path 27 · LiTraj / Materials Project',
    source: 'https://doi.org/10.1038/s41524-025-01571-z',
  },
  {
    label: 'OMol25',
    title: 'Off equilibrium',
    units: 'Å',
    format: 'XYZ · 1.3 kB',
    atoms: offEquilibrium.atoms,
    image: offEquilibrium.ink,
    note: 'Inspect C₄H₁₄N₄OS₃ at a peak force of 32.99 eV/Å. This DFT snapshot has inferred bonds and can differ from a relaxed structure.',
    credit: 'OMol25 · ColabFit · Neutral validation row 1008 · CC BY 4.0',
    source: 'https://huggingface.co/datasets/colabfit/OMol25_neutral_validation',
    open: omolPickHref(offEquilibrium),
    file: offEquilibrium.file,
  },
  {
    ...galleryFile('research_cu'),
    label: 'Copper',
    title: 'Copper potentials',
    units: 'Å',
    format: 'LAMMPS dump · 2.56 MB',
    image: '/gallery/snapshots/research_cu.jpg',
    note: 'Compare 58 potentials on a synthetic crystal. Error colors include random variation. Open in Lupi for the Cu mapping and units missing from the dump.',
    credit: 'Lupine illustration · NIST potential benchmarks',
    source: 'https://www.ctcms.nist.gov/potentials/',
  },
  {
    ...galleryFile('graphene_ribbon'),
    label: 'Graphene',
    title: 'Graphene ribbon',
    units: 'Å',
    format: 'XYZ · 6.1 kB',
    image: '/gallery/snapshots/graphene_ribbon.jpg',
    note: 'Find the 16 hydrogens that cap the two armchair edges. This constructed ribbon repeats along one axis. Bond lines are inferred.',
    credit: 'Lupine model · Atomic Simulation Environment',
    source: 'https://ase-lib.org/ase/build/build.html#ase.build.graphene_nanoribbon',
  },
];

// Path 27's five GPAW single points, in meV relative to the first image.
// Keep the full science bundle out of the landing page.
const profile = [0, 9.1, 79.3, 5.1, -0.1];

function EnergyProfile() {
  return (
    <figure className="sample-energy">
      <svg viewBox="0 0 120 60" role="img" aria-label={`GPAW energies relative to the first image, in meV, are ${profile.join(', ')}`}>
        <path d="M6 52H114" stroke="currentColor" opacity=".3" />
        <polyline points={profile.map((e, i) => `${6 + 27 * i},${52 - e * 0.55}`).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" />
        {profile.map((e, i) => <circle key={i} cx={6 + 27 * i} cy={52 - e * 0.55} r="4" fill="currentColor" />)}
      </svg>
      <figcaption>GPAW · 79.3 meV</figcaption>
    </figure>
  );
}

/** The file request is opt-in, even for the first sample. */
function FilePreview({ file }: { file: string }) {
  const [text, setText] = useState<string>();
  return (
    <details onToggle={async (event) => {
      if (!event.currentTarget.open || text) return;
      setText('Reading…');
      try {
        const response = await fetch(file, { headers: { Range: 'bytes=0-1023' } });
        if (!response.ok || response.headers.get('content-type')?.includes('text/html')) throw new Error();
        const head = await response.blob();
        setText((await head.slice(0, 1024).text()).split('\n').slice(0, 12).join('\n'));
      } catch {
        setText('Could not read the preview. Try downloading the file.');
      }
    }}>
      <summary>Preview file · {file.split('/').pop()}</summary>
      <pre tabIndex={0} aria-label="First lines" aria-live="polite">{text}</pre>
    </details>
  );
}

export function ResearchSamples() {
  const [sample, select] = useState(samples[0]);
  return (
    <section aria-labelledby="samples-title">
      <h2 id="samples-title">Try a research sample</h2>
      <div className="sample-card">
        <div className="sample-options" role="group" aria-label="Sample files">
          {samples.map((item) => (
            <button key={item.file} type="button" aria-pressed={item === sample} onClick={() => select(item)}>
              {item.label}
            </button>
          ))}
        </div>
        <div className="sample-info" aria-live="polite" aria-atomic="true">
          {sample.image
            ? <img src={sample.image} width="100" height="98" alt="" loading="lazy" />
            : sample.figure && <sample.figure />}
          <div>
            <h3>{sample.title}</h3>
            <p>{sample.format}</p>
            <p>{sample.atoms} atoms · {sample.units}</p>
          </div>
        </div>
        <p>{sample.note}</p>
        <a className="sample-credit" href={sample.source} target="_blank" rel="noreferrer">{sample.credit} ↗</a>
        <div className="sample-actions">
          <a href={sample.open}>Open in viewer</a>
          <a href={sample.file} download>Download</a>
        </div>
        <FilePreview key={sample.file} file={sample.file} />
      </div>
    </section>
  );
}
