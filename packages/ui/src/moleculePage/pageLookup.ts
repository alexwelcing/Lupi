import galleryData from '../gallery-data.json';
import { hasMoleculePage, hasMoleculePageEntry } from './pages';

// Only the viewer needs to look up a page by its source file. Keep the
// full gallery out of the opening drawing and its relay.
const PAGE_ID_BY_FILE = new Map(
  galleryData.filter(hasMoleculePageEntry).map(entry => [`/${entry.file}`, entry.id]),
);

/**
 * The molecule page for what the viewer shows: the gallery card it was opened
 * from, else its source file (a saved view or a shared link of a gallery
 * molecule loads by URL). Null for anything without a page.
 */
export function moleculePageIdFor(activeCardId: string | null | undefined, sourceUrl?: string | null): string | null {
  if (hasMoleculePage(activeCardId)) return activeCardId;
  if (!sourceUrl) return null;
  try {
    const pathname = decodeURIComponent(new URL(sourceUrl, 'https://lupi.live').pathname);
    return PAGE_ID_BY_FILE.get(pathname) ?? null;
  } catch {
    return null;
  }
}
