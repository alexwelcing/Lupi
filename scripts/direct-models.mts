import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BOND_KIND, DEFAULT_BOND_TOLERANCE, MOLECULAR_RECIPE_MAX_ATOMS } from '../packages/core/src/bonds/index.ts';
import { ELEMENT_DATA } from '../packages/core/src/elements.ts';
import { resolveTypeColor, resolveTypeDisplayRadius } from '../packages/core/src/frameSemantics.ts';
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
    if (!recipe || recipe === 'source') continue;
    const graph = getPerceivedBonds(frame, { recipe, tolerance: DEFAULT_BOND_TOLERANCE });
    if (!graph || graph.kinds.some(kind => kind !== BOND_KIND.covalent)) continue;

    const model: DirectModel = {
      id, title, file: '/' + file, source: bytes.toString('utf8'), hasPage: hasMoleculePage(id),
      styles: stats[0].types.map(z => ({
        z, symbol: ELEMENT_DATA[z].symbol,
        color: resolveTypeColor(frame, z), radius: resolveTypeDisplayRadius(frame, z),
      })),
      bonds: Array.from(graph.pairs),
    };

    // Only opt into the compact reader when the same original source bytes
    // produce bit-identical positions, atom identities and fit bounds.
    const decoded = unpack(model);
    if (!bytes.equals(Buffer.from(model.source)) || decoded.slots.length !== frame.natoms ||
        decoded.positions.some((value, i) => !Object.is(value, frame.positions[i])) ||
        decoded.slots.some((slot, i) => model.styles[slot].z !== frame.types[i])) {
      throw new Error(`[direct-models] ${id} disagrees with the full XYZ parser`);
    }
    const json = JSON.stringify(model);
    models.set(id, json);
    digest.update(json);
  }
  // One release key keeps individual hashes out of every startup bundle.
  return { models, hash: digest.digest('hex').slice(0, 12) };
}
