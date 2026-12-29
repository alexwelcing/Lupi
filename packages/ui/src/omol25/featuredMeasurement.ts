import { computeRenderArtifactDigestV1 } from '@atlas/core';
import {
  OMOL25_FEATURED_FILE_PATH, OMOL25_LICENSE_URL, omolRecordId, validateOmolFeaturedFile,
  type OmolFeaturedFileV1,
} from '@atlas/core/omol25';
import { computeDecodedRenderFrameDigestV3 } from '../renderArtifactSource';

/** Verify the exact public response, including the two opaque IDs in its comment.
 * This runs only when preparing or restoring a measurement, never at open. */
async function verify(blob: Blob, path: string) {
  const response = await fetch(OMOL25_FEATURED_FILE_PATH, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!response.ok || response.redirected) return null;
  const manifest: OmolFeaturedFileV1 = await response.json();
  if (validateOmolFeaturedFile(manifest).length) return null;
  const pick = manifest.picks.find(item => item.xyz === path);
  if (!pick) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (await computeRenderArtifactDigestV1(bytes) !== 'sha256:' + pick.sha256) return null;

  const text = new TextDecoder().decode(bytes);
  const parts = text.split('\n', 2)[1]?.trim().split(' | ');
  const { id, row, dataset, collection, configurationId, propertyId, sha256 } = pick;
  if (!configurationId.startsWith('CO_') || omolRecordId(configurationId) !== configurationId
    || !propertyId.startsWith('PO_') || omolRecordId(propertyId) !== propertyId
    || !parts?.includes('configuration_id=' + configurationId) || !parts.includes('property_id=' + propertyId)) return null;
  const { parseXyzText } = await import('@atlas/parsers');
  const { frames } = parseXyzText(text);
  const record = frames[0]?.sourceRecord;
  if (frames.length !== 1 || frames[0].natoms !== pick.atoms || record?.row !== row || record.source !== dataset
    || record.collection !== collection || record.license !== manifest.license || !record.method) return null;

  return {
    path, digest: await computeDecodedRenderFrameDigestV3(frames[0]),
    source: {
      id, row, dataset, collection, configurationId, propertyId, sha256, method: record.method,
      datasetUrl: 'https://huggingface.co/datasets/' + dataset,
      license: manifest.license, licenseUrl: OMOL25_LICENSE_URL, citation: manifest.citation,
    },
  };
}

// One small receipt per immutable response. Compare the live frame on every use.
const receipts = new WeakMap<Blob, ReturnType<typeof verify>>();
export async function verifiedFeaturedSource(blob: Blob, path: string, digest: string) {
  const pending = receipts.get(blob) ?? verify(blob, path);
  receipts.set(blob, pending);
  const result = await pending.catch(() => null);
  if (!result && pending === receipts.get(blob)) receipts.delete(blob);
  return result?.path === path && result.digest === digest ? result.source : null;
}
