import { deepStrictEqual } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { directFrame } from '../apps/web/src/directFrame.ts';
import { BOND_KIND, DEFAULT_BOND_TOLERANCE, DISTANCE_RECIPE_ID, MOLECULAR_RECIPE_MAX_ATOMS } from '../packages/core/src/bonds/index.ts';
import { ELEMENT_DATA, hexToRgb } from '../packages/core/src/elements.ts';
import { resolveTypeColor, resolveTypeDisplayRadius } from '../packages/core/src/frameAppearance.ts';
import { hasAngstromDistances, resolveAtomicNumber } from '../packages/core/src/frameSemantics.ts';
import { parseXyzBytes } from '../packages/parsers/src/xyzParser.ts';
import { getPerceivedBonds, resolveFrameRecipe } from '../packages/ui/src/bonds/perceivedBonds.ts';
import { unpack, type DirectModel } from '../packages/ui/src/direct/model.ts';
import { EXAMPLES, type GalleryExample } from '../packages/ui/src/gallery/catalog.ts';
import { hasMoleculePage } from '../packages/ui/src/moleculePage/pages.ts';

// Leave every trajectory, external asset and scene with custom semantics
// on the standard viewer path. No manually maintained list of molecules.
function candidate(e: GalleryExample) {
  return e.available && !e.route && !e.sourceUrl && !e.isTrajectory && e.frames === '1'
    && e.file.endsWith('.xyz') && !e.file.includes('://')
    && Number(e.atoms.replace(/,/g, '')) <= MOLECULAR_RECIPE_MAX_ATOMS
    && !e.atomTypeMap && !e.distanceUnit && e.initialShowBonds == null && !e.colorBy
    && e.initialAtomScale == null && !e.initialBackgroundPreset && !e.labelsUrl
    && !e.outputs && e.sciencePathIndex == null && !e.scienceManifestSha256;
}

export function directModels(publicDir: string) {
  const models = new Map<string, string>();
  const elements: typeof ELEMENT_DATA = {};
  const digest = createHash('sha256');
  for (const entry of EXAMPLES) {
    if (!candidate(entry)) continue;
    const { id, title, file } = entry;
    const bytes = readFileSync(path.join(publicDir, file));
    const { frames, stats } = parseXyzBytes(bytes);
    const frame = frames[0];
    if (frames.length !== 1 || !frame.natoms || frame.natoms > MOLECULAR_RECIPE_MAX_ATOMS
        || frame.periodic || frame.properties?.size || frame.sourceRecord || frame.chemistry) continue;

    const recipe = resolveFrameRecipe(frame, { profile: 'auto', frameCount: 1 });
    // The compact card uses the XYZ row number as the atom ID, source Å,
    // and raw element numbers. Richer semantics belong to the full viewer.
    if (recipe !== DISTANCE_RECIPE_ID || !hasAngstromDistances(frame)
        || frame.ids.some((id, i) => id !== i + 1)
        || stats[0].types.some(z => resolveAtomicNumber(frame, z) !== z)) continue;
    const graph = getPerceivedBonds(frame, { recipe, tolerance: DEFAULT_BOND_TOLERANCE });
    if (!graph || graph.kinds.some(kind => kind !== BOND_KIND.covalent)) continue;

    // The parser reports bounds over the stored Float32 coordinates.
    const [x0, x1, y0, y1, z0, z1] = stats[0].bounds;
    const diagonal = Math.hypot(x1-x0, y1-y0, z1-z0);
    const styles = stats[0].types.map(z => ({
      z, symbol: ELEMENT_DATA[z].symbol,
      color: hexToRgb(resolveTypeColor(frame, z)), radius: resolveTypeDisplayRadius(frame, z),
    }));
    const model: DirectModel = {
      id, title, source: bytes.toString('utf8'), hasPage: hasMoleculePage(id),
      timestep: frame.timestep || undefined,
      styles, diagonal, center: [(x0+x1)/2, (y0+y1)/2, (z0+z1)/2],
      radius: diagonal/2 + Math.max(...styles.map(style => style.radius)),
      bonds: Array.from(graph.pairs),
    };

    // Check the exact representation sent to the browser, including metadata,
    // typed arrays, source bonds and XYZ box bounds.
    const json = JSON.stringify(model);
    const published: DirectModel = JSON.parse(json);
    const decoded = unpack(published);
    // The raster bounds enclose each stick with the endpoint spheres.
    if (model.styles.some(style => style.radius < decoded.bondRadius)) continue;
    if (!bytes.equals(Buffer.from(published.source))) throw new Error(`[direct-models] ${id} changed XYZ bytes`);
    deepStrictEqual(directFrame(decoded), frame, `[direct-models] ${id} disagrees with the full XYZ parser`);
    for (const { z } of model.styles) elements[z] = ELEMENT_DATA[z];
    models.set(id, json);
    digest.update(json);
  }
  // One release key keeps individual hashes out of every startup bundle.
  return { models, elements, hash: digest.digest('hex').slice(0, 12) };
}
