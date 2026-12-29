import { computeRenderArtifactDigestV1, normalizeDistanceSemantics } from '@atlas/core';
import { OMOL25_FEATURED_DATASET, omolFeaturedPath, omolPickKey } from '@atlas/core/omol25';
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
  featuredOmolXyz?: Blob;
}

/** A public gallery ID or a fetched featured response is required.
 * A local filename, CID or saved snapshot cannot establish this identity. */
export function measurementSource(file: LoadedFile | null, activeCardId: string | null): MeasurementSource | null {
  if (!file || file.trajectory.totalFrames !== 1 || file.trajectory.frames.length !== 1) return null;
  const frame = file.trajectory.frames[0];
  if (!frame) return null;
  if (activeCardId === null && file.featuredOmolXyz) {
    const record = frame.sourceRecord;
    if (record?.dataset !== 'omol25' || record.collection !== 'neutral-validation' || record.row === null
      || record.source !== OMOL25_FEATURED_DATASET || !record.method
      || file.sourceUrl !== omolFeaturedPath(record.row)) return null;
    return {
      id: omolPickKey(record.row), title: `OMol25 · Neutral validation row ${record.row}`,
      path: file.sourceUrl, method: record.method, frame, featuredOmolXyz: file.featuredOmolXyz,
    };
  }
  const entry = EXAMPLES.find(item => item.id === activeCardId);
  if (!entry?.available || entry.route || entry.sourceUrl || entry.frames !== '1' || entry.isTrajectory
    || (!entry.file.startsWith('gallery/curated/') && !isFccControl(entry.id, entry.file)) || !entry.file.endsWith('.xyz')
    || file.sourceUrl !== resolveExampleUrl(entry)) return null;
  return { id: entry.id, title: entry.title, method: entry.metadata?.method, path: entry.file, frame };
}

export interface MeasurementRecord {
  url: string;
  text: string;
  json: string;
  frameDigest: string;
}

/** Keep gallery v1 stable. Featured OMol25 v2 also binds the XYZ hash and
 * opaque source IDs. Both use one-based ordered rows and detect accidental edits. */
async function measurementToken(source: MeasurementSource, rows: number[], frameDigest: string) {
  const featured = source.featuredOmolXyz
    ? await (await import('./omol25/featuredMeasurement')).verifiedFeaturedSource(source.featuredOmolXyz, source.path, frameDigest)
    : null;
  if (source.featuredOmolXyz && (!featured || featured.id !== source.id || featured.method !== source.method)) return null;
  const version = featured ? 'v2' : 'v1';
  const payload = JSON.stringify([
    `lupi.measurement.${version}`, source.id, source.path, source.method, source.frame.periodic, frameDigest, rows,
    ...(featured ? [featured.sha256, featured.configurationId, featured.propertyId] : []),
  ]);
  const digest = await computeRenderArtifactDigestV1(new TextEncoder().encode(payload));
  return { token: `${version}.${rows.join('-')}.${digest.slice('sha256:'.length)}`, featured };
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
  const verified = await measurementToken(source, rows, frameDigest);
  if (!verified) return null;
  const { featured, token } = verified;
  if (featured) url.searchParams.set('load', source.path);
  else url.searchParams.set('sim', source.id);
  url.searchParams.set('measure', token);
  const kind = result.kind === 'angle' ? 'Angle A–B–C (vertex B)' : 'Distance A–B';
  const sourceUrl = new URL(source.path, url.origin).href;
  const provenanceUrl = isFccControl(source.id, source.path) ? new URL(FCC_PROVENANCE, url.origin).href : undefined;
  const displayValue = measurementValueLabel(result);
  const text = [
    `Lupi · ${source.title} · ${kind} = ${displayValue}`,
    ...(featured ? [
      `OMol25 XYZ · ${featured.method} · ${sourceUrl}`,
      `${featured.dataset} · ${featured.configurationId} · ${featured.propertyId}`,
      `${featured.citation} · ${featured.license} · ${featured.licenseUrl}`,
      `Source XYZ · sha256:${featured.sha256}`,
    ] : [`Gallery XYZ · ${source.method ?? 'Lupi gallery'} · ${sourceUrl}`]),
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
    schema: featured ? 'lupi.measurement-record.v2' : 'lupi.measurement-record.v1',
    source: featured
      ? { ...featured, title: source.title, url: sourceUrl }
      : { galleryId: source.id, title: source.title, url: sourceUrl, provenanceUrl, method: source.method ?? null },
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
  if (!source || params.getAll('measure').length !== 1
    || ['molecule', 's', 'replay', 'remix', 'view'].some(key => params.has(key))) return null;
  if (source.featuredOmolXyz) {
    if (params.has('sim') || params.getAll('load').length !== 1 || params.get('load') !== source.path) return null;
  } else if (params.has('load') || params.getAll('sim').length !== 1 || params.get('sim') !== source.id) return null;
  const token = params.get('measure')!;
  const match = /^v[12]\.([1-9]\d{0,5}-[1-9]\d{0,5}(?:-[1-9]\d{0,5})?)\.[0-9a-f]{64}$/.exec(token);
  if (!match || !token.startsWith(source.featuredOmolXyz ? 'v2.' : 'v1.')) return null;
  const rows = match[1].split('-').map(Number);
  const measurement = captureMeasurement(source.frame, 0, rows.length === 2 ? 'distance' : 'angle', rows.map(row => row - 1));
  if (resolveMolecularMeasurement(source.frame, 0, measurement)?.status !== 'ready') return null;
  const digest = await computeDecodedRenderFrameDigestV3(source.frame);
  return token === (await measurementToken(source, rows, digest))?.token ? measurement : null;
}
