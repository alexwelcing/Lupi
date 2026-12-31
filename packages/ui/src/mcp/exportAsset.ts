import { computeRenderArtifactDigestV1 } from '@atlas/core';
import { runPrepareCapture } from '@atlas/scene';
import { validateArtifactBytesV1 } from '../export/artifactByteValidation';
import { assertBrowserImageExportIntent } from '../export/renderCaptureState';
import { useStore, type ExportRequest } from '../store';
import { getLupiRendererRuntime } from '../viewer/createLupiRenderer';
import { createBrowserRenderArtifactPlanV1, createInlineBrowserDeliveryV1 } from './renderArtifactAdapter';
import { clamp, readNumber, readString } from './tools';
import type { LupiMcpRequest, LupiMcpResponseResult } from './types';

function clampInt(value: number, min: number, max: number) {
  return Math.round(clamp(value, min, max));
}

type ExportAssetFormat = 'png' | 'jpeg' | 'webp' | 'glb';

const DEFAULT_IMAGE_SIZE = 1024;
const MAX_IMAGE_SIZE = 4096;
const DEFAULT_INLINE_ASSET_BYTES = 32 * 1024 * 1024;
const MAX_INLINE_ASSET_BYTES = 128 * 1024 * 1024;

function readBoundedInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
  field: string,
): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    throw new Error(`lupi.export_asset ${field} must be an integer from ${minimum} through ${maximum}.`);
  }
  return value as number;
}

function readExportAssetFormat(value: unknown): ExportAssetFormat | undefined {
  const raw = readString(value)?.toLowerCase();
  if (!raw) return undefined;
  if (raw === 'jpg') return 'jpeg';
  return raw === 'png' || raw === 'jpeg' || raw === 'webp' || raw === 'glb'
    ? raw
    : undefined;
}

function extensionForExportAsset(format: ExportAssetFormat) {
  return format === 'jpeg' ? 'jpg' : format;
}

function safeBaseName(value: string) {
  return value
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9._-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'lupi-asset';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

interface StoreExportResult {
  blob: Blob;
  filename: string;
  progress: Array<{ phase: string; done: number; total: number }>;
}

export function runStoreExport(request: Partial<ExportRequest>, timeoutMs: number): Promise<StoreExportResult> {
  const state = useStore.getState();
  if (state.exportRequest?.type) {
    throw new Error('An export is already in progress. Wait for it to finish before calling lupi.export_asset again.');
  }

  const progress: StoreExportResult['progress'] = [];
  return new Promise((resolve, reject) => {
    let settled = false;
    let started = false;
    let ownedRequest: ExportRequest | null = null;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      // Before the mounted exporter starts, this request is safe to remove
      // (for example when the viewer route is absent). Once encoding starts,
      // GLTFExporter/USDZExporter/toBlob have no reliable abort primitive: keep
      // the exact request as the store lock until that owner completes cleanup.
      // Never clear a newer request that happened to replace this one.
      const currentState = useStore.getState();
      if (!started && currentState.exportRequest === ownedRequest) {
        currentState.clearExportRequest();
      }
      reject(new Error(`Timed out waiting for viewer export after ${timeoutMs} ms. Ensure the 3D viewer route is mounted.`));
    }, timeoutMs);

    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback();
    };

    state.triggerExport({
      ...request,
      onStart: () => {
        started = true;
      },
      onProgress: (phase, done, total) => {
        progress.push({ phase, done, total });
      },
      onComplete: (success, blob, filename, failure) => {
        finish(() => {
          if (!success || !blob || !filename) {
            reject(new Error(
              failure
                ? `${failure.code}: ${failure.message}`
                : 'Viewer export failed before producing an asset blob.',
            ));
            return;
          }
          resolve({ blob, filename, progress });
        });
      },
    });
    ownedRequest = useStore.getState().exportRequest;
  });
}

/**
 * The live view never moves for an export: the capture renders a copy of the
 * spec's camera (export/renderCaptureState.ts), so a fitted export leaves the
 * visitor's camera alone. The atom scale is scene state the capture draws, so
 * a boosted scale holds only while the export runs and is put back after it
 * (unless something else changed it meanwhile).
 */
export async function exportViewerAsset(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  let boost = null as { from: number; to: number } | null;
  try {
    return await exportAsset(request, (from, to) => {
      boost = { from, to };
    });
  } finally {
    const live = useStore.getState();
    if (boost && live.atomScale === boost.to) live.setAtomScale(boost.from);
  }
}

async function exportAsset(
  request: LupiMcpRequest,
  onAtomScaleBoost: (from: number, to: number) => void,
): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  if (!state.file) throw new Error('No molecule is loaded.');
  const args = request.arguments;
  const rawFormat = args.format ?? args.type;
  const parsedFormat = readExportAssetFormat(rawFormat);
  if (rawFormat !== undefined && !parsedFormat) {
    throw new Error('lupi.export_asset format must be png, jpeg, jpg, webp, or glb. USDZ remains available only as a non-addressed interactive export.');
  }
  const format = parsedFormat ?? 'png';
  const image = format === 'png' || format === 'jpeg' || format === 'webp';
  if (!image) {
    const rasterOnlyField = ['resolution', 'width', 'height', 'transparent', 'fitCamera', 'atomScale']
      .find((field) => args[field] !== undefined);
    if (rasterOnlyField) {
      throw new Error(`lupi.export_asset ${format.toUpperCase()} does not accept raster field ${rasterOnlyField}.`);
    }
  }
  if (args.resolution !== undefined && (
    !args.resolution || typeof args.resolution !== 'object' || Array.isArray(args.resolution)
  )) {
    throw new Error('lupi.export_asset resolution must be an object.');
  }
  const resolution = (args.resolution ?? {}) as Record<string, unknown>;
  const width = readBoundedInteger(args.width ?? resolution.width, DEFAULT_IMAGE_SIZE, 64, MAX_IMAGE_SIZE, 'width');
  const height = readBoundedInteger(args.height ?? resolution.height, width, 64, MAX_IMAGE_SIZE, 'height');
  if (args.transparent !== undefined && typeof args.transparent !== 'boolean') {
    throw new Error('lupi.export_asset transparent must be a boolean.');
  }
  const transparent = args.transparent === true;
  if (image) {
    assertBrowserImageExportIntent(format as 'png' | 'jpeg' | 'webp', transparent);
  }
  if (args.baseName !== undefined && typeof args.baseName !== 'string') {
    throw new Error('lupi.export_asset baseName must be a string.');
  }
  const baseName = safeBaseName((args.baseName as string | undefined) ?? `Lupi-${format}-${state.file.name}`);
  const requestedTimeout = readNumber(args.timeoutMs)
    ?? (readNumber(args.timeoutSeconds) !== undefined ? readNumber(args.timeoutSeconds)! * 1000 : undefined);
  const timeoutMs = clampInt(requestedTimeout ?? (image ? 30_000 : 180_000), 1000, 600_000);
  const maxInlineBytes = readBoundedInteger(
    args.maxInlineBytes ?? args.maxBytes,
    DEFAULT_INLINE_ASSET_BYTES,
    1024,
    MAX_INLINE_ASSET_BYTES,
    'maxInlineBytes',
  );

  let exportRequest: Partial<ExportRequest> = image
    ? {
      type: 'image',
      format: format as 'png' | 'jpeg' | 'webp',
      resolution: { width, height },
      transparent,
      baseName,
    }
    : {
      type: 'glb',
      format: 'glb',
      baseName,
  };

  if (image) {
    if (args.fitCamera !== undefined && typeof args.fitCamera !== 'boolean') {
      throw new Error('lupi.export_asset fitCamera must be a boolean.');
    }
    if (args.atomScale !== undefined && (
      typeof args.atomScale !== 'number'
      || !Number.isFinite(args.atomScale)
      || args.atomScale < 0.1
      || args.atomScale > 8
    )) {
      throw new Error('lupi.export_asset atomScale must be a finite number from 0.1 through 8.');
    }
  }

  // The renderer backend is part of the artifact identity, and the viewer
  // corrects its provisional camera fit when the canvas first measures itself.
  // Right after a load both may still be pending (WebGPU device setup takes a
  // moment), and a late refit would move the camera under the planned
  // snapshot. Plan from the viewer's state once it has settled.
  await waitForViewerReady(timeoutMs);
  // Settle toys first (a coasting camera writes its pose to the store), as the capture will.
  runPrepareCapture();
  const viewState = useStore.getState();
  if (viewState.file !== state.file || !viewState.file) {
    throw new Error('The loaded molecule changed before the export started; retry lupi.export_asset.');
  }

  let plannedCameraPosition = viewState.cameraPosition;
  let plannedCameraTarget = viewState.cameraTarget;
  let plannedAtomScale = viewState.atomScale;
  let shouldFit = false;

  if (image) {
    const currentFrame = viewState.file.trajectory.frames[viewState.frame];
    if (!currentFrame) throw new Error(`Frame ${viewState.frame} is unavailable.`);
    const natoms = currentFrame.natoms;
    const desiredFit = args.fitCamera as boolean | undefined;
    shouldFit = desiredFit ?? natoms < 5000;
    if (shouldFit) {
      const { min, max } = viewState.file.trajectory.globalBounds;
      const center: [number, number, number] = [
        (min[0] + max[0]) / 2,
        (min[1] + max[1]) / 2,
        (min[2] + max[2]) / 2,
      ];
      const distance = Math.hypot(
        max[0] - min[0],
        max[1] - min[1],
        max[2] - min[2],
      ) * 1.4;
      plannedCameraPosition = [center[0], center[1], center[2] + distance];
      plannedCameraTarget = center;
    }
    const desiredScale = args.atomScale as number | undefined;
    if (desiredScale !== undefined) {
      plannedAtomScale = clamp(desiredScale, 0.1, 8);
    } else if (natoms < 200) {
      // Always boost small molecules so the asset fills the frame.
      plannedAtomScale = clamp(1.8, 0.1, 8);
    }

  }

  // Validate and finalize the prospective snapshot before mutating the live
  // viewer. Unsupported layers (for example asynchronous raster bonds) must
  // fail without leaving a fitted camera or boosted atom scale behind.
  const planningState = image
    ? {
      ...viewState,
      cameraPosition: plannedCameraPosition,
      cameraTarget: plannedCameraTarget,
      atomScale: plannedAtomScale,
    }
    : viewState;
  const filename = `${baseName}-frame${planningState.frame + 1}.${extensionForExportAsset(format)}`;
  const artifactPlan = await createBrowserRenderArtifactPlanV1(planningState, {
    format,
    ...(image
      ? { width, height, transparent }
      : (args.transparent === undefined ? {} : { transparent })),
    delivery: createInlineBrowserDeliveryV1(maxInlineBytes, filename),
  });
  if (image) {
    const liveState = useStore.getState();
    if (liveState.atomScale !== plannedAtomScale) {
      onAtomScaleBoost(liveState.atomScale, plannedAtomScale);
      liveState.setAtomScale(plannedAtomScale);
    }
  }
  const exportState = useStore.getState();
  exportRequest = {
    ...exportRequest,
    artifactSpec: artifactPlan.spec,
    artifactDelivery: artifactPlan.request.delivery,
    specId: artifactPlan.specId,
    rendererFingerprint: artifactPlan.rendererFingerprint,
    artifactKey: artifactPlan.artifactKey,
  };

  const result = await runStoreExport(exportRequest, timeoutMs);
  if (result.blob.size > maxInlineBytes) {
    throw new Error(
      `Exported ${format.toUpperCase()} is ${result.blob.size.toLocaleString()} bytes, above maxInlineBytes ${maxInlineBytes.toLocaleString()}. ` +
      'Retry with a smaller molecule/view or a larger maxInlineBytes value.',
    );
  }

  // A successful exporter callback is not proof of format conformance. Sniff
  // and decode the immutable bytes before computing or returning any claimed
  // artifact identity. This also establishes MIME when Blob.type is empty.
  const validatedArtifact = await validateArtifactBytesV1(result.blob, {
    format,
    ...(image ? { width, height } : {}),
    alpha: image ? (transparent ? 'transparent' : 'opaque') : 'not-applicable',
  });

  // The fitted camera lives only in the spec; everything else is the live view's.
  const postExportState = image && shouldFit
    ? { ...useStore.getState(), cameraPosition: plannedCameraPosition, cameraTarget: plannedCameraTarget }
    : useStore.getState();
  const postExportPlan = await createBrowserRenderArtifactPlanV1(postExportState, {
    format,
    ...(image ? { width, height, transparent } : {}),
    delivery: createInlineBrowserDeliveryV1(maxInlineBytes, filename),
  });
  if (
    postExportPlan.specId !== artifactPlan.specId
    || postExportPlan.rendererFingerprint !== artifactPlan.rendererFingerprint
    || postExportPlan.artifactKey !== artifactPlan.artifactKey
  ) {
    throw new Error('Viewer render state changed during export; the unidentifiable bytes were discarded. Retry from a stable view.');
  }

  const mimeType = validatedArtifact.mimeType;
  const artifactDigest = await computeRenderArtifactDigestV1(validatedArtifact.bytes);
  const dataBase64 = bytesToBase64(validatedArtifact.bytes);
  return {
    asset: {
      format,
      filename: result.filename || `${baseName}-frame${exportState.frame + 1}.${extensionForExportAsset(format)}`,
      mimeType,
      byteLength: validatedArtifact.bytes.byteLength,
      width: image ? width : undefined,
      height: image ? height : undefined,
      dataBase64,
      dataUrl: `data:${mimeType};base64,${dataBase64}`,
      contractVersion: artifactPlan.spec.version,
      sourceContentDigest: artifactPlan.spec.source.contentDigest,
      specId: artifactPlan.specId,
      rendererFingerprint: artifactPlan.rendererFingerprint,
      artifactKey: artifactPlan.artifactKey,
      artifactDigest,
    },
    progress: result.progress,
  };
}

/**
 * Resolve once the viewer canvas has recorded its renderer and measured its
 * viewport (CameraManager stores the aspect and corrects the provisional fit
 * in the same effect), or after `timeoutMs` (the caller then fails with the
 * adapter's or the exporter's message).
 */
async function waitForViewerReady(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const ready = () => {
    const aspect = useStore.getState().cameraViewportAspect;
    return Boolean(getLupiRendererRuntime()) && Number.isFinite(aspect) && aspect > 0;
  };
  while (!ready() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
