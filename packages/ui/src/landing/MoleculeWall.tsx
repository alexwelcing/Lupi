import { useContext, useEffect, useState } from 'react';
import { displayFormula, LOCAL_MOLECULES, type LocalMolecule } from './moleculeIndex';
import { lightInkTile, openLocalMolecule, previewRectIn } from './MoleculeFinder';
import { LandingIntentContext } from './landingIntent';
import { hasMoleculePage, moleculePagePath } from '../moleculePage/pages';
import { inkTileSrc, prefetchInkModel, preloadInkTiles } from './inkTiles';
import { StructurePairs } from './StructurePairs';
import { useNearViewport } from './useNearViewport';

const FIRST_PAGE = 8;

// Allow a natural break in long names without inserting spaces or hyphens
// into a copied name. Keep the catalog title as the only source of text.
function wrapTitle(title: string) {
  const split = title.search(/(?:fullerene|nephrine|ethylamine|methane|ethane|aldehyde|hexanone|butane|nitrile|benzene)$/i);
  return split > 0 ? <>{title.slice(0, split)}<wbr />{title.slice(split)}</> : title;
}

function atomsLabel(atoms: number): string {
  if (atoms >= 1_000_000) return `${(atoms / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (atoms >= 1000) return `${Math.round(atoms / 1000)}k`;
  return atoms ? String(atoms) : '';
}

/**
 * Dense wall of every molecule that opens with one click. Tiles are plain
 * links so they work before hydration and in crawlers: to the molecule's own
 * page (`/m/<id>`) when it has one, else the viewer (`/?sim=<id>`). A click
 * loads in place so the viewer takes over without a full navigation, the
 * tile's preview growing into the sage relay stage on the way; a new tab or a
 * copied link gets the page.
 *
 * Ink tiles: a molecule with a page shows its own ink drawing (the /m
 * page's, at its opening pose) on the sage plate. A tap lights it, the relay
 * grows the drawing to the size the 3D view will draw it, and the viewer
 * opens in ink at the same pose before the light comes on (Ink-to-Light).
 */
export function MoleculeWall() {
  const [expanded, setExpanded] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const intent = useContext(LandingIntentContext);
  const [gridRef, loadArt] = useNearViewport<HTMLUListElement>();
  const shown = expanded ? LOCAL_MOLECULES : LOCAL_MOLECULES.slice(0, FIRST_PAGE);
  // The ink tiles' poses arrive at idle, before a tap.
  useEffect(() => preloadInkTiles(), []);

  const open = (event: React.MouseEvent<HTMLAnchorElement>, molecule: LocalMolecule) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if (opening) return;
    setOpening(molecule.id);
    // A tap is intent: fetch the viewer while the molecule loads.
    intent.prefetchViewer();
    const ink = inkTileSrc(molecule.id) !== null;
    if (ink) lightInkTile(event.currentTarget);
    // The relay grows the tile's preview (or ink drawing) into the sage stage.
    openLocalMolecule(molecule.id, { source: 'tile', fromRect: previewRectIn(event.currentTarget), ink })
      .catch(() => undefined)
      .finally(() => setOpening(null));
  };

  const tileProps = (molecule: LocalMolecule): React.AnchorHTMLAttributes<HTMLAnchorElement> => ({
    href: hasMoleculePage(molecule.id) ? moleculePagePath(molecule.id) : `/?sim=${encodeURIComponent(molecule.id)}`,
    'aria-busy': opening === molecule.id,
    onClick: event => open(event, molecule),
    // A drawing's model arrives only when a visitor reaches its tile.
    onPointerEnter: () => prefetchInkModel(molecule.id),
    onTouchStart: () => prefetchInkModel(molecule.id),
    onFocus: () => prefetchInkModel(molecule.id),
  });

  return (
    <section id="molecules" className="wall student-width" aria-labelledby="wall-title">
      <div className="wall-head">
        <h2 id="wall-title">Curated structures</h2>
        <a className="wall-gallery" href="/library/gallery">Full gallery <span aria-hidden="true">→</span></a>
      </div>
      <StructurePairs tileProps={tileProps} />
      <ul ref={gridRef} className="wall-grid">
        {shown.map((molecule) => (
          <li key={molecule.id}>
            <a
              {...tileProps(molecule)}
              aria-label={`Open ${molecule.title}`}
              title={molecule.subtitle}
            >
              {inkTileSrc(molecule.id) ? (
                <img className="ink-tile" src={loadArt ? inkTileSrc(molecule.id)! : undefined} alt="" width="48" height="48" loading="lazy" decoding="async" />
              ) : molecule.image ? (
                <img src={loadArt ? molecule.image : undefined} alt="" width="48" height="48" loading="lazy" decoding="async" />
              ) : (
                <span
                  className="wall-mark"
                  aria-hidden="true"
                  style={{ background: `linear-gradient(135deg, ${molecule.colors[0]}, ${molecule.colors[1]})` }}
                >
                  {molecule.title.slice(0, 1)}
                </span>
              )}
              <span className="wall-text">
                <strong>{wrapTitle(molecule.title)}</strong>
                <small>
                  {molecule.formula ? displayFormula(molecule.formula) : molecule.domain}
                  {molecule.atoms ? ` · ${atomsLabel(molecule.atoms)} atoms` : ''}
                </small>
              </span>
            </a>
          </li>
        ))}
      </ul>
      {!expanded && LOCAL_MOLECULES.length > FIRST_PAGE && (
        <button type="button" className="student-secondary wall-more" onClick={() => setExpanded(true)}>
          Show all {LOCAL_MOLECULES.length} gallery examples
        </button>
      )}
    </section>
  );
}
