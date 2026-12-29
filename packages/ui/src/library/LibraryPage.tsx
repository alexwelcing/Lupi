import { lazy, Suspense, useMemo } from 'react';
import { EXTERNAL_RESEARCH_DATASETS } from '@atlas/core';
import type { MoleculeProvider } from '../molecules/types';
import { EXAMPLES } from '../gallery/catalog';
import { OmolOpenerStatus, OmolPickTiles, useOmolOpener } from '../landing/OmolShelf';
import { OMOL_INDEXED_ROWS, omolShelfTruth, todaysOmolPicks } from '../landing/omolPicks';
import { OMOL_PICKS } from '../landing/omolShelf.data';
import { libraryPath, type LibraryCollectionId } from '../viewer/viewerRoutes';
import { LibraryBrowser } from './LibraryBrowser';
import { GalleryCollection } from './GalleryCollection';
import { ResearchCollection } from './ResearchCollection';
import { RandomStructure } from './RandomStructure';

const Omol25Collection = lazy(() => import('./Omol25Collection').then((module) => ({ default: module.Omol25Collection })));
const PotentialsCollection = lazy(() =>
  import('./PotentialsCollection').then((module) => ({ default: module.PotentialsCollection })),
);

interface CollectionNav {
  id: Exclude<LibraryCollectionId, 'random'>;
  label: string;
  note: string;
}

const NAV: CollectionNav[] = [
  { id: 'all', label: 'All sources', note: 'one search' },
  { id: 'omol25', label: 'OMol25', note: `${(OMOL_INDEXED_ROWS / 1e6).toFixed(1)}M rows` },
  { id: 'gallery', label: 'Lupi gallery', note: `${EXAMPLES.length} entries` },
  { id: 'research', label: 'Zenodo research', note: `${EXTERNAL_RESEARCH_DATASETS.length} records` },
  { id: 'potentials', label: 'NIST potentials', note: 'catalog' },
];

const TITLES: Record<LibraryCollectionId, { heading: string; lede: string }> = {
  all: {
    heading: 'Find a structure',
    lede: 'Search across collections, or pick a source to browse its full catalog.',
  },
  gallery: {
    heading: 'The full Lupi gallery.',
    lede: 'Every curated coordinate file and trajectory Lupi ships or streams, by domain, type, and functional group.',
  },
  omol25: {
    heading: 'Open Molecules 2025.',
    lede: `${OMOL_INDEXED_ROWS.toLocaleString('en-US')} indexed rows across five overlapping collections. Two full splits and three previews include repeated molecules.`,
  },
  research: {
    heading: 'Cited research files.',
    lede: 'Eight versioned LAMMPS records fetched from Zenodo only when you open them.',
  },
  potentials: {
    heading: 'NIST interatomic potentials.',
    lede: 'The NIST Interatomic Potentials Repository catalog, with Lupi demo trajectories where they exist.',
  },
  random: {
    heading: 'Surprise me.',
    lede: 'One random structure from the 34.3M-row OMol25 neutral training set.',
  },
};

export type LibraryPageProps =
  | { collection: 'all'; providers: MoleculeProvider[] }
  | { collection: Exclude<LibraryCollectionId, 'all'>; providers?: never };

export function LibraryPage({ collection, providers }: LibraryPageProps) {
  const copy = TITLES[collection];
  return (
    <main id="main" className={`library student-width library--${collection}`}>
      <section className="library-hero" aria-labelledby="library-title">
        <p className="student-eyebrow">Library</p>
        <h1 id="library-title">{copy.heading}</h1>
        <p className="student-deck">{copy.lede}</p>
      </section>
      <nav className="library-nav" aria-label="Library collections">
        {NAV.map((item) => (
          <a key={item.id} href={libraryPath(item.id)} aria-current={collection === item.id ? 'page' : undefined}>
            {item.label} <small>{item.note}</small>
          </a>
        ))}
        <a href={libraryPath('random')} aria-current={collection === 'random' ? 'page' : undefined}>
          Surprise me
        </a>
      </nav>
      <Suspense fallback={<p className="student-result-count">Loading collection…</p>}>
        {collection === 'all' && <LibraryBrowser providers={providers} picks={<OmolPicksRow />} />}
        {collection === 'gallery' && <GalleryCollection />}
        {collection === 'omol25' && <Omol25Collection />}
        {collection === 'research' && <ResearchCollection />}
        {collection === 'potentials' && <PotentialsCollection />}
        {collection === 'random' && <RandomStructure />}
      </Suspense>
    </main>
  );
}

/** Six of today's featured OMol25 picks below the search controls (bundled; no fetch). */
function OmolPicksRow() {
  const picks = useMemo(() => todaysOmolPicks(), []);
  const opener = useOmolOpener();
  return (
    <section className="omol-shelf omol-shelf--library" aria-labelledby="library-omol-picks">
      <div className="library-section-head">
        <h2 id="library-omol-picks">OMol25 picks</h2>
        <p>
          <a href="/library/omol25">Explore all five collections and {OMOL_PICKS.length} picks →</a>
        </p>
      </div>
      <OmolPickTiles picks={picks} entry="library" opener={opener} />
      <OmolOpenerStatus opener={opener} />
      <p className="omol-shelf__caption">{omolShelfTruth()}</p>
    </section>
  );
}
