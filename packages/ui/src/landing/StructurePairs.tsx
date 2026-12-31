import { useSyncExternalStore, type AnchorHTMLAttributes } from 'react';
import { nomenclatureForGalleryId } from '../galleryNomenclature';
import { moleculeInkPath } from '../moleculePage/pages';
import { displayFormula, LOCAL_MOLECULES, type LocalMolecule } from './moleculeIndex';
import { ALL_EXAMPLES, publicAssetUrl } from './shared';
import { useNearViewport } from './useNearViewport';
import './structure-pairs.css';

const pairs = [
  {
    slug: 'scent', label: 'Scent', ids: ['geraniol', 'linalool'],
    question: 'Where does the oxygen sit?',
    clue: 'Two fragrance molecules, one formula. Rotate each in 3D and find the carbon nearest oxygen (row 1).',
    answer: 'In geraniol that carbon sits at the end of a chain. In linalool it branches out to three other carbons.',
  },
  {
    slug: 'spice', label: 'Spice', ids: ['gingerol', 'curcumin'],
    question: 'How many rings can you find?',
    clue: 'From ginger to turmeric, these two structures each hold 47 atoms.',
    answer: 'Gingerol has one ring and a long tail. Curcumin has a ring at each end of its chain.',
  },
  {
    slug: 'cocoa', label: 'Cocoa', ids: ['caffeine', 'theobromine'],
    question: 'What’s extra in caffeine?',
    clue: 'Compare these relatives found in coffee and cocoa. Look just outside the fused rings.',
    answer: 'Caffeine has three methyl groups. Theobromine has two, with a hydrogen in place of the third. The net difference is CH₂.',
  },
  {
    slug: 'rings', label: 'Rings', ids: ['ethylene_oxide', 'acetaldehyde'],
    question: 'Which oxygen is nearly the same distance from both carbons?',
    clue: 'Use Measure to compare the oxygen in row 1 with the carbons in rows 2 and 3.',
    answer: 'In these models both distances round to 1.433 Å for ethylene oxide. For acetaldehyde they are 2.402 Å and 1.226 Å, respectively.',
  },
  {
    slug: 'carbon', label: 'Carbon', ids: ['c60_buckyball', 'cnt_6_6'],
    question: 'Which shape repeats?',
    clue: 'One element can form a closed cage or a hollow tube. Try looking down the tube in 3D.',
    answer: 'The nanotube file specifies a repeating cell 9.838 Å long with 96 atoms. The 60-atom cage closes on itself.',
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
  const [platesRef, loadArt] = useNearViewport<HTMLDivElement>();
  const pair = useSyncExternalStore(subscribe, pairFromHash, () => undefined) ?? pairs[0];

  return (
    <section className="pair-study" data-pair={pair.slug} aria-label="Compare structures">
      <nav aria-label="Choose a pair">
        {pairs.map(item => (
          <a key={item.slug} href={'#pair-' + item.slug} aria-current={pair === item ? 'location' : undefined}>
            {item.label}
          </a>
        ))}
      </nav>
      <div className="pair-prompt" aria-live="polite" aria-atomic="true">
        <h3>{pair.question}</h3>
        <p>{pair.clue}</p>
      </div>
      <div ref={platesRef} className="pair-plates">
        {pair.ids.map(id => {
          const molecule = LOCAL_MOLECULES.find(item => item.id === id)!;
          const source = nomenclatureForGalleryId(id);
          const title = id === 'c60_buckyball' ? 'C₆₀ cage' : molecule.title;
          return (
            <div className="pair-plate" key={id}>
              <a {...tileProps(molecule)} aria-label={`Open ${title} in 3D`} aria-describedby={'composition-' + id}>
                <img className="ink-tile" src={loadArt ? moleculeInkPath(id) : undefined} alt="" width="200" height="200" loading="lazy" decoding="async" />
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
        <details key={pair.slug}>
          <summary><span>Reveal answer</span><span>Hide answer</span></summary>
          <p>{pair.answer}</p>
        </details>
        <p>{pair.slug === 'carbon' ? 'Constructed models' : 'PubChem 3D conformers in XYZ'}. Bond lines inferred from distances. Drawings scaled separately.</p>
      </div>
    </section>
  );
}
