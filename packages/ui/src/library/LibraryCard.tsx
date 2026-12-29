import { omolCardTruth, omol25Collection, omolFeaturedPath, omolStructurePath, parseOmolStructurePath } from '@atlas/core/omol25';
import type { MoleculeHit, MoleculeSourceId } from '../molecules/types';

export const SOURCE_LABEL: Record<MoleculeSourceId, string> = {
  gallery: 'Lupi gallery',
  research: 'Zenodo research',
  nist: 'NIST potential',
  saved: 'Saved view',
  pubchem: 'PubChem',
  omol: 'OMol25',
  library: 'Library',
  social: 'Social QR',
};

/**
 * One sentence about where the coordinates come from and what the viewer
 * adds. This is the contract's core rule made visible: the card never lets a
 * viewer inference read as dataset truth. Pure over the hit so it is testable.
 */
export function describeHitTruth(hit: MoleculeHit): string {
  switch (hit.source) {
    case 'omol':
      return omolCardTruth();
    case 'research':
      return hit.load.kind === 'url' && hit.load.atomTypeMap
        ? 'Source file streamed from Zenodo with a catalog element map.'
        : 'Source file streamed from Zenodo. LAMMPS type IDs stay opaque unless a map exists.';
    case 'nist':
      return hit.load.kind === 'url'
        ? 'NIST demo trajectory computed with this potential.'
        : 'No demo trajectory. Opens a procedural crystal built in the viewer, not NIST data.';
    case 'pubchem':
      return 'PubChem record with its own connection table as source bonds.';
    case 'gallery':
      return 'Curated Lupi coordinate file. Bond lines are distance-inferred guides.';
    case 'saved':
      return 'Your saved view, reopened from its original source.';
    case 'library':
      return 'Library entry resolved through its recorded load path.';
    case 'social':
      return 'Social QR archive authored as atoms and bonds.';
    default:
      return '';
  }
}

export function provenanceLine(hit: MoleculeHit): string | null {
  if (!hit.provenance) return null;
  const host = (() => {
    try {
      return new URL(hit.provenance.sourceUrl).hostname.replace(/^www\./, '');
    } catch {
      return null;
    }
  })();
  return [host, hit.provenance.doi, hit.provenance.license].filter(Boolean).join(' · ');
}

export function LibraryCard({
  hit,
  busy,
  onOpen,
  activeElements = [],
}: {
  hit: MoleculeHit;
  busy: boolean;
  onOpen: (hit: MoleculeHit) => void;
  activeElements?: string[];
}) {
  const provenance = provenanceLine(hit);
  const record = hit.source === 'omol' && hit.load.kind === 'url' ? parseOmolStructurePath(hit.load.url) : null;
  const ids = record ? hit.tags?.filter((tag) => /^(CO|PO)_/.test(tag)) : undefined;
  return (
    <article className={`library-card library-card--${hit.source}`}>
      <button type="button" onClick={() => onOpen(hit)} disabled={busy} aria-busy={busy} aria-label={`Open ${hit.title}`}>
        <span className="library-card-head">
          <h3>{hit.title}</h3>
          <span className="library-badge">{SOURCE_LABEL[hit.source]}</span>
        </span>
        {record && (
          <span className="library-card-subtitle">{omol25Collection(record.collection).label} · Row {record.row}</span>
        )}
        {hit.subtitle && <span className="library-card-subtitle">{hit.subtitle}</span>}
        {hit.elements && hit.elements.length > 0 && (
          <span className="library-elements" aria-label="Elements">
            {hit.elements.slice(0, 10).map((symbol) => (
              <span key={symbol} className={activeElements.includes(symbol) ? 'is-active' : undefined}>
                {symbol}
              </span>
            ))}
            {hit.elements.length > 10 && <span>+{hit.elements.length - 10}</span>}
          </span>
        )}
        {provenance && (
          <span className="library-provenance" title={hit.provenance?.citation}>
            {provenance}
          </span>
        )}
        {hit.notice && <span className="library-notice">{hit.notice}</span>}
        <span className="library-truth">{describeHitTruth(hit)}</span>
        {record && !busy && <span className="omol-open">Open in viewer →</span>}
        {busy && <span className="library-card-busy">Opening…</span>}
      </button>
      {record && (
        <div className="omol-record">
          <a
            href={record.featured ? omolFeaturedPath(record.row) : omolStructurePath(record.collection, record.row)}
            download={`omol25-${record.collection}-${record.row}.xyz`}
            aria-label={`Download XYZ for ${hit.title}, ${omol25Collection(record.collection).label} row ${record.row}`}
          >Download XYZ</a>
          {ids && ids.length > 0 && (
            <details>
              <summary>Record IDs</summary>
              {ids.map((id) => <code key={id}>{id}</code>)}
            </details>
          )}
        </div>
      )}
    </article>
  );
}
