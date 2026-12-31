import { useSyncExternalStore, type AnchorHTMLAttributes } from 'react';
import { InkImage } from './InkImage';
import { nomenclatureForGalleryId } from '../galleryNomenclature';
import { displayFormula, LOCAL_MOLECULES, type LocalMolecule } from './moleculeIndex';
import { ALL_EXAMPLES, publicAssetUrl } from './shared';
import './structure-pairs.css';

const pairs = [
  {
    slug: 'scent', label: 'Scent', ids: ['geraniol', 'linalool'],
    title: 'Alcohol isomers',
    contrast: 'The carbon bonded to oxygen sits at the end of the chain in geraniol. In linalool it connects to three other carbons.',
  },
  {
    slug: 'spice', label: 'Spice', ids: ['gingerol', 'curcumin'],
    title: 'Ring positions',
    contrast: 'Gingerol has one ring and a long tail. Curcumin has a ring at each end of its chain.',
  },
  {
    slug: 'cocoa', label: 'Cocoa', ids: ['caffeine', 'theobromine'],
    title: 'Methyl groups',
    contrast: 'Caffeine has three methyl groups. Theobromine has two, with a hydrogen in place of the third. The net difference is CH₂.',
  },
  {
    slug: 'rings', label: 'Rings', ids: ['ethylene_oxide', 'acetaldehyde'],
    title: 'Oxygen–carbon distances',
    contrast: 'From oxygen in row 1 to the carbons in rows 2 and 3, both distances round to 1.433 Å for ethylene oxide. For acetaldehyde they are 2.402 Å and 1.226 Å.',
  },
  {
    slug: 'carbon', label: 'Carbon', ids: ['c60_buckyball', 'cnt_6_6'],
    title: 'Cage and periodic tube',
    contrast: 'The nanotube file specifies a repeating cell 9.838 Å long with 96 atoms. The 60-atom cage closes on itself.',
  },
];

export function pairFromHash() {
  return pairs.find(pair => window.location.hash === '#pair-' + pair.slug);
}

function subscribe(notify: () => void) {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
}

type TileProps = (molecule: LocalMolecule) => AnchorHTMLAttributes<HTMLAnchorElement>;

export function StructurePairs({ tileProps }: { tileProps: TileProps }) {
  const pair = useSyncExternalStore(subscribe, pairFromHash, () => undefined);

  if (!pair) return <a href="#pair-scent" className="pair-toggle">Compare structures +</a>;

  return (
    <section id={'pair-' + pair.slug} className="pair-study" data-pair={pair.slug} aria-label="Compare structures">
      <nav aria-label="Choose a pair">
        {pairs.map(item => (
          <a key={item.slug} href={'#pair-' + item.slug} aria-current={pair === item ? 'location' : undefined}>
            {item.label}
          </a>
        ))}
      </nav>
      <div className="pair-prompt" aria-live="polite" aria-atomic="true">
        <h3>{pair.title}</h3>
        <p>{pair.contrast}</p>
      </div>
      <div className="pair-plates">
        {pair.ids.map(id => {
          const molecule = LOCAL_MOLECULES.find(item => item.id === id)!;
          const source = nomenclatureForGalleryId(id);
          const title = id === 'c60_buckyball' ? 'C₆₀ cage' : molecule.title;
          return (
            <div className="pair-plate" key={id}>
              <a {...tileProps(molecule)} aria-label={`Open ${title} in 3D`} aria-describedby={'composition-' + id}>
                <InkImage className="ink-tile" id={id} size={200} />
                <strong>{title}</strong>
                <span id={'composition-' + id}>
                  {molecule.formula && displayFormula(molecule.formula) + ' · '}{molecule.atoms} atoms
                </span>
                <span className="pair-open">Open in 3D <span aria-hidden="true">→</span></span>
              </a>
              {source?.pubchemCid && source.sourceUrl ? (
                <a className="pair-source" href={source.sourceUrl}>PubChem CID {source.pubchemCid}</a>
              ) : (
                <a className="pair-source" href={publicAssetUrl(ALL_EXAMPLES.find(item => item.id === id)!.file)} download>
                  {title} XYZ ↓
                </a>
              )}
            </div>
          );
        })}
      </div>
      <div className="pair-notes">
        <p>{pair.slug === 'carbon' ? 'Constructed models' : 'PubChem 3D conformers in XYZ'}. Bond lines inferred from distances. Drawings scaled separately.</p>
        <a className="pair-toggle" href="#molecules">Close comparison −</a>
      </div>
    </section>
  );
}
