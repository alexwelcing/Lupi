import { computeRenderArtifactDigestV1, normalizeDistanceSemantics } from '@atlas/core';
import type { Frame } from '@atlas/core/types';
import { FCC_PROVENANCE, isFccControl } from './gallery/fccAlloy';
import { EXAMPLES, resolveExampleUrl } from './gallery/catalog';
import {
  captureMeasurement,
  measurementValueLabel,
  resolveMolecularMeasurement,
  type MolecularMeasurement,
} from './measurements';
import { computeDecodedRenderFrameDigestV3 } from './renderArtifactSource';
import type { LoadedFile } from './store';

export interface MeasurementSource {
  id: string;
  title: string;
  path: string;
  method?: string;
  frame: Frame;
}

/** Only the gallery loader's own public single-frame XYZ can be linked.
 * A local filename, a CID or a saved snapshot cannot establish this identity. */
export function measurementSource(file: LoadedFile | null, activeCardId: string | null): MeasurementSource | null {
  const entry = EXAMPLES.find(item => item.id === activeCardId);
  if (!entry?.available || entry.route || entry.sourceUrl || entry.frames !== '1' || entry.isTrajectory
    || (!entry.file.startsWith('gallery/curated/') && !isFccControl(entry.id, entry.file)) || !entry.file.endsWith('.xyz')
    || !file || file.sourceUrl !== resolveExampleUrl(entry)
    || file.trajectory.totalFrames !== 1 || file.trajectory.frames.length !== 1) return null;
  const frame = file.trajectory.frames[0];
  if (!frame) return null;
  return { id: entry.id, title: entry.title, method: entry.metadata?.method, path: entry.file, frame };
}

export interface MeasurementRecord {
  url: string;
  text: string;
  json: string;
  frameDigest: string;
}

/** V1 is ordered, one-based frame rows. Three rows mean an angle at B.
 * The checksum detects source drift and accidental edits. It is not a signature. */
async function measurementToken(source: MeasurementSource, rows: number[], frameDigest: string) {
  const payload = JSON.stringify(['lupi.measurement.v1', source.id, source.path, source.method, source.frame.periodic, frameDigest, rows]);
  const digest = await computeRenderArtifactDigestV1(new TextEncoder().encode(payload));
  return `v1.${rows.join('-')}.${digest.slice('sha256:'.length)}`;
}

export async function createMeasurementRecord(
  source: MeasurementSource, measurement: MolecularMeasurement, origin: string,
): Promise<MeasurementRecord | null> {
  if (measurement.capturedFrame !== 0) return null;
  const result = resolveMolecularMeasurement(source.frame, 0, measurement);
  if (result?.status !== 'ready') return null;
  const rows = result.atoms.map(atom => atom.index + 1);
  const frameDigest = await computeDecodedRenderFrameDigestV3(source.frame);
  const url = new URL('/', origin);
  url.searchParams.set('sim', source.id);
  url.searchParams.set('measure', await measurementToken(source, rows, frameDigest));
  const kind = result.kind === 'angle' ? 'Angle A–B–C (vertex B)' : 'Distance A–B';
  const sourceUrl = new URL(source.path, url.origin).href;
  const provenanceUrl = isFccControl(source.id, source.path) ? new URL(FCC_PROVENANCE, url.origin).href : undefined;
  const displayValue = measurementValueLabel(result);
  const text = [
    `Lupi · ${source.title} · ${kind} = ${displayValue}`,
    `Gallery XYZ · ${source.method ?? 'Lupi gallery'} · ${sourceUrl}`,
    `Frame 1 · rows start at 1 · decoded timestep ${source.frame.timestep} (defaults to frame index)`,
    result.coordinateProvenance,
    ...(provenanceUrl ? [`Control provenance · ${provenanceUrl}`] : []),
    'Decoded Float32 coordinates, shown for reproducibility. Extra digits do not indicate precision.',
    ...result.atoms.map((atom, i) => `${'ABC'[i]} · ${atom.label} · (x, y, z) = (${atom.position.join(', ')})`),
    'Direct Cartesian geometry. No minimum image, unwrapping or bond assignment.',
    `Decoded frame v3 · ${frameDigest}`,
    url.href,
  ].join('\n');
  // Reuse the verified rows and unrounded value. Only decoded coordinates
  // belong in the record. XYZ atom IDs may be synthetic.
  const distance = normalizeDistanceSemantics(source.frame.distanceSemantics);
  const json = JSON.stringify({
    schema: 'lupi.measurement-record.v1',
    source: { galleryId: source.id, title: source.title, url: sourceUrl, provenanceUrl, method: source.method ?? null },
    frame: {
      number: 1,
      decodedTimestep: source.frame.timestep,
      xyzLatticeDeclared: source.frame.periodic ?? null,
      decodedFrameDigestV3: frameDigest,
    },
    coordinates: { storage: 'Float32', unit: distance.kind, provenance: distance.provenance, rowBase: 1 },
    atoms: result.atoms.map((atom, i) => ({
      role: 'ABC'[i], row: rows[i], label: atom.label, xyz: atom.position,
    })),
    measurement: {
      kind: result.kind,
      ...(result.kind === 'angle' ? { vertex: 'B' } : {}),
      value: result.value,
      unit: result.unit,
      displayValue,
      periodicTreatment: result.periodicTreatment,
    },
    reopenUrl: url.href,
  }, null, 2);
  return { url: url.href, text, json, frameDigest };
}

/** Recalculate from the currently loaded source. Never accept a value, units or coordinates from a URL. */
export async function readMeasurementLink(
  source: MeasurementSource | null, params: URLSearchParams,
): Promise<MolecularMeasurement | null> {
  if (!source || params.getAll('sim').length !== 1 || params.get('sim') !== source.id
    || params.getAll('measure').length !== 1
    || ['load', 'molecule', 's', 'replay', 'remix', 'view'].some(key => params.has(key))) return null;
  const token = params.get('measure')!;
  const match = /^v1\.([1-9]\d{0,5}-[1-9]\d{0,5}(?:-[1-9]\d{0,5})?)\.[0-9a-f]{64}$/.exec(token);
  if (!match) return null;
  const rows = match[1].split('-').map(Number);
  const measurement = captureMeasurement(source.frame, 0, rows.length === 2 ? 'distance' : 'angle', rows.map(row => row - 1));
  if (resolveMolecularMeasurement(source.frame, 0, measurement)?.status !== 'ready') return null;
  const digest = await computeDecodedRenderFrameDigestV3(source.frame);
  return token === await measurementToken(source, rows, digest) ? measurement : null;
}
