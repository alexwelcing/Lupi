/**
 * MCP tool registry for AI control of the Lupi viewer.
 *
 * These tools complement the original browser bridge tools in
 * `mcpViewerBridge.tsx` with fine-grained control over playback, camera,
 * visuals, and state serialization.
 */

import { useStore, type BackgroundBackdropShape, type BackgroundBackdropPattern } from '../store';
import { getCameraRig } from '../camera/rigApi';
import type { AssessmentContext, AssetEnvelope, AssessmentSource } from '@atlas/assessment';
import type { LupiMcpRequest, LupiMcpResponseResult, LupiMcpToolDefinition } from './types';
import type { LupiMcpRendererStatus } from './driver';
import { getLupiRendererRuntime } from '../viewer/createLupiRenderer';
import { executionClassV2 } from '../export/exportProfileV2';
import { MCP_TOOL_DEFINITIONS } from './toolManifest';
import {
  OmolSlowError,
  RemoteOmolWarmingError,
  remoteOmolHit,
  remoteOmolPage,
  type RemoteOmolCollectionId,
  type RemoteOmolPage,
} from '../molecules/remoteOmol';
import { LUPI_VIEWER_MCP_VERSION } from './protocol';
import { OMOL25_COLLECTION_IDS, OMOL25_VIEWER_BOND_RECIPE } from '@atlas/core/omol25';

/* ─── Helpers ─── */

export function readNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return undefined;
}

function readBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

export function readString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Private-network assessment URLs are a local-preview convenience only. */
export function isLocalAssessmentOrigin(origin: string): boolean {
  try {
    const { hostname } = new URL(origin);
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

function readTuple3(value: unknown): [number, number, number] | undefined {
  if (!Array.isArray(value) || value.length !== 3) return undefined;
  const nums = value.map((v) => (typeof v === 'string' ? Number(v) : v));
  if (nums.every((n) => typeof n === 'number' && !Number.isNaN(n))) {
    return nums as [number, number, number];
  }
  return undefined;
}

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

/* ─── Tool handlers ─── */

async function handleSetFrame(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const frame = readNumber(request.arguments.frame);
  if (frame === undefined) throw new Error('lupi.set_frame requires a numeric "frame" argument.');
  const state = useStore.getState();
  if (!state.file) throw new Error('No molecule is loaded.');
  const totalFrames = state.file.trajectory.totalFrames;
  const safeFrame = Math.max(0, Math.min(Math.floor(frame), Math.max(0, totalFrames - 1)));
  state.setFrame(safeFrame);
  return { frame: safeFrame };
}

async function handlePlay(): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  if (!state.file) throw new Error('No molecule is loaded.');
  if (!state.playing) state.togglePlay();
  return { playing: true };
}

async function handlePause(): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  if (state.playing) state.togglePlay();
  return { playing: false };
}

async function handleSetPlaybackSpeed(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const speed = readNumber(request.arguments.speed);
  if (speed === undefined) throw new Error('lupi.set_playback_speed requires a numeric "speed" argument.');
  const safeSpeed = clamp(speed, 0.0625, 16);
  useStore.getState().setPlaybackSpeed(safeSpeed);
  return { playbackSpeed: safeSpeed };
}

async function handleSetCameraPreset(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const preset = readString(request.arguments.preset ?? request.arguments.camera);
  if (!preset) throw new Error('lupi.set_camera_preset requires a "preset" argument.');
  const state = useStore.getState();
  if (!state.file) throw new Error('No molecule is loaded.');
  state.setCameraPreset(preset as Parameters<typeof state.setCameraPreset>[0]);
  return { cameraPreset: preset };
}

async function handleSetCamera(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const position = readTuple3(request.arguments.position);
  const target = readTuple3(request.arguments.target);
  const fov = readNumber(request.arguments.fov);
  const state = useStore.getState();
  if (!state.file) throw new Error('No molecule is loaded.');
  if (position && target) {
    state.setCameraState(position, target);
  } else if (position || target || fov !== undefined) {
    throw new Error('lupi.set_camera requires both "position" and "target" tuples, or "fov" alongside a complete camera spec.');
  }
  if (fov !== undefined) {
    useStore.setState({ cameraFov: clamp(fov, 5, 120) });
  }
  return { cameraPosition: state.cameraPosition, cameraTarget: state.cameraTarget, cameraFov: state.cameraFov };
}

async function handleFitCamera(): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  if (!state.file) throw new Error('No molecule is loaded.');
  state.fitCameraView();
  const fittedState = useStore.getState();
  return {
    cameraPosition: fittedState.cameraPosition,
    cameraTarget: fittedState.cameraTarget,
  };
}

async function handleSetBackground(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  const args = request.arguments;
  const patch: Record<string, unknown> = {};

  const preset = readString(args.preset ?? args.backgroundPreset);
  if (preset !== undefined) state.setBackgroundPreset(preset);
  const style = readString(args.style ?? args.backgroundStyle);
  if (style !== undefined) state.setBackgroundStyle(style as Parameters<typeof state.setBackgroundStyle>[0]);
  const motionPaused = readBoolean(args.motionPaused ?? args.backgroundMotionPaused);
  if (motionPaused !== undefined) state.setBackgroundMotionPaused(motionPaused);
  const motionSpeed = readNumber(args.motionSpeed ?? args.backgroundMotionSpeed);
  if (motionSpeed !== undefined) state.setBackgroundMotionSpeed(clamp(motionSpeed, 0, 4));
  const opacity = readNumber(args.opacity ?? args.backgroundOpacity);
  if (opacity !== undefined) state.setBackgroundOpacity(clamp(opacity, 0, 1));
  const brightness = readNumber(args.brightness ?? args.backgroundBrightness);
  if (brightness !== undefined) state.setBackgroundBrightness(clamp(brightness, 0, 2));
  const saturation = readNumber(args.saturation ?? args.backgroundSaturation);
  if (saturation !== undefined) state.setBackgroundSaturation(clamp(saturation, 0, 2));
  const contrast = readNumber(args.contrast ?? args.backgroundContrast);
  if (contrast !== undefined) state.setBackgroundContrast(clamp(contrast, 0, 2));
  const yaw = readNumber(args.yaw ?? args.yawDegrees ?? args.backgroundYawDegrees);
  if (yaw !== undefined) state.setBackgroundYawDegrees(yaw);
  const pitch = readNumber(args.pitch ?? args.pitchDegrees ?? args.backgroundPitchDegrees);
  if (pitch !== undefined) state.setBackgroundPitchDegrees(pitch);
  const shape = readString(args.shape ?? args.backdropShape ?? args.backgroundBackdropShape) as BackgroundBackdropShape | undefined;
  if (shape !== undefined) state.setBackgroundBackdropShape(shape);
  const pattern = readString(args.pattern ?? args.backdropPattern ?? args.backgroundBackdropPattern) as BackgroundBackdropPattern | undefined;
  if (pattern !== undefined) state.setBackgroundBackdropPattern(pattern);
  const radius = readNumber(args.radius ?? args.backdropRadius ?? args.backgroundBackdropRadius);
  if (radius !== undefined) state.setBackgroundBackdropRadius(clamp(radius, 0.25, 5));

  return { backgroundPreset: state.backgroundPreset, ...patch };
}

async function handleSetPostprocess(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  const preset = readString(request.arguments.preset ?? request.arguments.postprocessPreset);
  const intensity = readNumber(request.arguments.intensity ?? request.arguments.postprocessIntensity);
  if (preset !== undefined) state.setPostprocessPreset(preset as Parameters<typeof state.setPostprocessPreset>[0]);
  if (intensity !== undefined) state.setPostprocessIntensity(clamp(intensity, 0, 1));
  return { postprocessPreset: state.postprocessPreset, postprocessIntensity: state.postprocessIntensity };
}

async function handleSetMaterial(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  const preset = readString(request.arguments.preset ?? request.arguments.materialPreset);
  const scene = readString(request.arguments.scene ?? request.arguments.materialScene);
  const intensity = readNumber(request.arguments.intensity ?? request.arguments.materialIntensity);
  const texture = readString(request.arguments.texture ?? request.arguments.atomTexture);

  if (scene !== undefined) state.applyMaterialScene(scene);
  if (preset !== undefined) state.setMaterialPreset(preset as Parameters<typeof state.setMaterialPreset>[0]);
  if (intensity !== undefined) state.setMaterialIntensity(clamp(intensity, 0, 2));
  if (texture !== undefined) state.setAtomTexture(texture as Parameters<typeof state.setAtomTexture>[0]);

  return {
    materialPreset: state.materialPreset,
    materialScene: state.materialScene,
    materialIntensity: state.materialIntensity,
    atomTexture: state.atomTexture,
  };
}

async function handleSetLighting(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  const args = request.arguments;

  const ambient = readNumber(args.ambient ?? args.ambientLightIntensity);
  if (ambient !== undefined) state.setAmbientLightIntensity(clamp(ambient, 0, 2));
  const dir = readNumber(args.dir ?? args.dirLightIntensity);
  if (dir !== undefined) state.setDirLightIntensity(clamp(dir, 0, 2));
  const rim = readNumber(args.rim ?? args.rimLightIntensity);
  if (rim !== undefined) state.setRimLightIntensity(clamp(rim, 0, 2));

  const keyAz = readNumber(args.keyAzimuth ?? args.keyLightAzimuth);
  if (keyAz !== undefined) state.setKeyLightAzimuth(keyAz);
  const keyEl = readNumber(args.keyElevation ?? args.keyLightElevation);
  if (keyEl !== undefined) state.setKeyLightElevation(keyEl);
  const fillAz = readNumber(args.fillAzimuth ?? args.fillLightAzimuth);
  if (fillAz !== undefined) state.setFillLightAzimuth(fillAz);
  const fillEl = readNumber(args.fillElevation ?? args.fillLightElevation);
  if (fillEl !== undefined) state.setFillLightElevation(fillEl);
  const rimAz = readNumber(args.rimAzimuth ?? args.rimLightAzimuth);
  if (rimAz !== undefined) state.setRimLightAzimuth(rimAz);
  const rimEl = readNumber(args.rimElevation ?? args.rimLightElevation);
  if (rimEl !== undefined) state.setRimLightElevation(rimEl);

  const fillColor = readString(args.fillColor ?? args.fillLightColor);
  if (fillColor !== undefined) state.setFillLightColor(fillColor);
  const rimColor = readString(args.rimColor ?? args.rimLightColor);
  if (rimColor !== undefined) state.setRimLightColor(rimColor);

  return {
    ambientLightIntensity: state.ambientLightIntensity,
    dirLightIntensity: state.dirLightIntensity,
    rimLightIntensity: state.rimLightIntensity,
  };
}

async function handleSetFilterShell(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  const args = request.arguments;
  const shape = readString(args.shape ?? args.filterShellShape);
  if (shape !== undefined) state.setFilterShellShape(shape as 'off' | 'sphere' | 'cube');
  const preset = readString(args.preset ?? args.filterShellPreset);
  if (preset !== undefined) state.setFilterShellPreset(preset as 'haze' | 'cryo' | 'prism' | 'graphite');
  const opacity = readNumber(args.opacity ?? args.filterShellOpacity);
  if (opacity !== undefined) state.setFilterShellOpacity(clamp(opacity, 0, 1));
  const radius = readNumber(args.radius ?? args.filterShellRadius);
  if (radius !== undefined) state.setFilterShellRadius(clamp(radius, 0.1, 4));
  return {
    filterShellShape: state.filterShellShape,
    filterShellPreset: state.filterShellPreset,
    filterShellOpacity: state.filterShellOpacity,
    filterShellRadius: state.filterShellRadius,
  };
}

async function handleSetVectorField(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  const fieldId = readString(request.arguments.fieldId ?? request.arguments.vectorField);
  const scale = readNumber(request.arguments.scale ?? request.arguments.vectorScale);
  const density = readNumber(request.arguments.density ?? request.arguments.vectorDensity);
  if (fieldId !== undefined) state.setVectorField(fieldId);
  if (scale !== undefined) state.setVectorScale(clamp(scale, 0.01, 10));
  if (density !== undefined) state.setVectorDensity(clamp(density, 0.01, 1));
  return { vectorField: state.vectorField, vectorScale: state.vectorScale, vectorDensity: state.vectorDensity };
}

async function handleSetAtomVisibility(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  const hiddenTypes = request.arguments.hiddenAtomTypes;
  if (Array.isArray(hiddenTypes)) {
    state.showAllAtomTypes();
    for (const t of hiddenTypes) {
      const n = typeof t === 'string' ? Number(t) : t;
      if (typeof n === 'number' && Number.isFinite(n)) state.toggleAtomType(n);
    }
  }
  const scales = request.arguments.atomTypeScales;
  if (scales && typeof scales === 'object' && !Array.isArray(scales)) {
    for (const [key, value] of Object.entries(scales)) {
      const type = Number(key);
      const scale = typeof value === 'string' ? Number(value) : value;
      if (typeof scale === 'number' && Number.isFinite(scale)) {
        state.setAtomTypeScale(type, clamp(scale, 0.1, 5));
      }
    }
  }
  return { hiddenAtomTypes: Array.from(state.hiddenAtomTypes), atomTypeScales: state.atomTypeScales };
}

async function handleAddAnnotation(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const atomIndex = readNumber(request.arguments.atomIndex);
  const text = readString(request.arguments.text);
  if (atomIndex === undefined || !text) {
    throw new Error('lupi.add_annotation requires numeric "atomIndex" and string "text" arguments.');
  }
  const state = useStore.getState();
  if (!state.file) throw new Error('No molecule is loaded.');
  state.addAnnotation(Math.floor(atomIndex), text);
  return { annotations: state.annotations };
}

async function handleRemoveAnnotation(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const id = readString(request.arguments.id);
  if (!id) throw new Error('lupi.remove_annotation requires an "id" argument.');
  const state = useStore.getState();
  state.removeAnnotation(id);
  return { annotations: state.annotations };
}

async function handleEncodeViewUrl(): Promise<LupiMcpResponseResult> {
  // The rig writes the store camera at rest: mid-coast it still holds the pose before the flick.
  getCameraRig()?.settleNow();
  const token = useStore.getState().encodeToURL();
  return { url: `${window.location.origin}${window.location.pathname}?s=${token}` };
}

async function handleResetViewer(): Promise<LupiMcpResponseResult> {
  useStore.getState().reset();
  return { reset: true };
}

type LoadExport = () => Promise<typeof import('./exportAsset')>;
let loadExport: LoadExport | undefined;

// The app entry owns the release-specific import. Bind it before mounting
// the bridge, keeping one identity for the lifetime of this tab.
export function bindAssetExport(loader: LoadExport) {
  loadExport ??= loader;
}

export async function handleExportAsset(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const source = useStore.getState().file;
  if (!source) throw new Error('No molecule is loaded. Call lupi.generate_molecule or lupi.load_molecule_url first.');
  if (!loadExport) throw new Error('The viewer has not registered asset export.');
  const { exportViewerAsset } = await loadExport();
  if (useStore.getState().file !== source) throw new Error('The loaded molecule changed while preparing the export.');
  return exportViewerAsset(request);
}

/** The renderer fields of `lupi.status`, the driver's status() and state(). */
export function readMcpRendererStatus(): LupiMcpRendererStatus {
  const runtime = getLupiRendererRuntime();
  return {
    rendererBackend: runtime?.backend ?? null,
    webGPUSupported: runtime ? runtime.backend === 'webgpu' : null,
    rendererExecutionClass: runtime ? executionClassV2(runtime.backend) : null,
  };
}

async function handleStatus(): Promise<LupiMcpResponseResult> {
  const state = useStore.getState();
  const frame = state.file?.trajectory.frames[state.frame];
  return {
    ready: true,
    version: LUPI_VIEWER_MCP_VERSION,
    ...readMcpRendererStatus(),
    toolCount: MCP_TOOL_DEFINITIONS.length,
    moleculeLoaded: Boolean(state.file),
    atomCount: frame?.natoms ?? 0,
    frame: state.frame,
    playing: state.playing,
  };
}

async function handleAssessAsset(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const args = request.arguments;
  const requestedSource = readString(args.source) ?? (args.url ? 'url' : args.envelope ? 'envelope' : 'active');
  const requestedMode = readString(args.mode) ?? 'fast';
  if (requestedMode !== 'fast') {
    throw new Error(`Browser assessment supports bounded fast mode only (received ${JSON.stringify(requestedMode)}). Deep streaming inspection has no command-line tool: call the @atlas/assessment library from Node (assessAsset or assessMany with mode 'deep').`);
  }
  let context = args.context && typeof args.context === 'object' && !Array.isArray(args.context)
    ? args.context as AssessmentContext
    : undefined;

  const { assessAsset, byteSourceFromUrl, envelopeSource, trajectorySource } = await import('@atlas/assessment');
  let source: AssessmentSource;
  if (requestedSource === 'active') {
    const state = useStore.getState();
    const file = state.file;
    if (!file) throw new Error('No materialized trajectory is loaded for assessment.');
    const residentFrames = file.trajectory.frames.reduce((count, frame) => count + (frame ? 1 : 0), 0);
    context = {
      ...context,
      metadata: {
        ...context?.metadata,
        lupiTrajectory: {
          totalFrames: file.trajectory.totalFrames,
          residentFrames,
          currentFrame: state.frame,
          residency: file.trajectory.residency?.mode ?? 'complete',
        },
      },
    };
    source = trajectorySource(file.trajectory, {
      name: file.name,
      size: file.size,
      sidecars: { thermo: Boolean(file.thermo), profiles: Boolean(file.profiles?.length) },
    });
  } else if (requestedSource === 'url') {
    const url = readString(args.url);
    if (!url) throw new Error('lupi.assess_asset requires "url" when source is "url".');
    source = byteSourceFromUrl(url, {
      timeoutMs: 5_000,
      maxBytes: 128 * 1024,
      allowPrivate: isLocalAssessmentOrigin(window.location.origin),
    });
  } else if (requestedSource === 'envelope') {
    if (!args.envelope || typeof args.envelope !== 'object' || Array.isArray(args.envelope)) {
      throw new Error('lupi.assess_asset requires an object "envelope" when source is "envelope".');
    }
    source = envelopeSource(args.envelope as AssetEnvelope);
  } else {
    throw new Error(`Unsupported assessment source: ${requestedSource}`);
  }

  const assessed = await assessAsset(source, context, { mode: 'fast' });
  return { assessment: assessed.report, execution: assessed.execution };
}

/* ─── Library ─── */

const OMOL_COLLECTIONS = new Set<string>(OMOL25_COLLECTION_IDS);

async function handleBrowseCollection(request: LupiMcpRequest): Promise<LupiMcpResponseResult> {
  const args = request.arguments ?? {};
  const collection = typeof args.collection === 'string' ? args.collection : 'neutral-train';
  if (!OMOL_COLLECTIONS.has(collection as RemoteOmolCollectionId)) {
    throw new Error(`Unknown OMol25 collection "${collection}". Expected one of ${[...OMOL_COLLECTIONS].join(', ')}.`);
  }
  const offset = typeof args.offset === 'number' && Number.isFinite(args.offset) ? Math.max(0, Math.floor(args.offset)) : 0;
  const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.max(1, Math.min(36, Math.floor(args.limit))) : 24;
  const formula = typeof args.formula === 'string' && args.formula.trim() ? args.formula.trim() : undefined;
  const query = typeof args.query === 'string' && args.query.trim() ? args.query.trim() : undefined;
  if (formula && query) throw new Error('Pass either "formula" (exact) or "query" (text), not both.');

  let page: RemoteOmolPage;
  try {
    page = await remoteOmolPage({ collection: collection as RemoteOmolCollectionId, offset, limit, formula, query });
  } catch (error) {
    if (error instanceof RemoteOmolWarmingError) {
      throw new Error(`${error.message} Retry after ${error.retryAfterSeconds} seconds.`);
    }
    if (error instanceof OmolSlowError) {
      throw new Error(`${error.message} Retry in a moment.`);
    }
    throw error;
  }

  return {
    collection: page.dataset,
    repository: page.repository,
    coverage: page.coverage,
    indexedRows: page.indexedRows,
    estimatedRows: page.estimatedRows,
    sourceRows: page.sourceRows ?? null,
    offset: page.offset,
    limit: page.limit,
    returnedRows: page.returnedRows,
    matchedRows: page.matchedRows,
    partial: page.partial,
    sourceTruth: {
      coordinates: 'source',
      bondTopology: 'not-provided',
      viewerBonds: { recipe: OMOL25_VIEWER_BOND_RECIPE, provenance: 'inferred' },
    },
    molecules: page.rows.map((row) => {
      const hit = remoteOmolHit(row);
      return {
        id: hit.id,
        source: hit.source,
        title: hit.title,
        subtitle: hit.subtitle,
        formula: hit.formula,
        elements: hit.elements,
        tags: hit.tags,
        // Charge and spin come from the record, never ColabFit's multiplicity column.
        charge: row.charge ?? null,
        spinMultiplicity: row.spinMultiplicity ?? null,
        chargeSource: row.chargeSource ?? 'unavailable',
        domain: row.domain ?? null,
        homoLumoGapEv: row.homoLumoGapEv ?? null,
        load: hit.load,
      };
    }),
  };
}

/* ─── Registry ─── */

export const LUPI_MCP_TOOLS: LupiMcpToolDefinition[] = [
  { name: 'lupi.status', description: 'Report MCP bridge readiness and viewer health.', handler: handleStatus },
  { name: 'lupi.assess_asset', description: 'Run a bounded fast assessment of a materialized Lupi asset without rendering or external scientific lookups.', handler: handleAssessAsset },
  { name: 'lupi.set_frame', description: 'Jump to a specific trajectory frame.', handler: handleSetFrame },
  { name: 'lupi.play', description: 'Start trajectory playback.', handler: handlePlay },
  { name: 'lupi.pause', description: 'Pause trajectory playback.', handler: handlePause },
  { name: 'lupi.set_playback_speed', description: 'Set playback speed multiplier.', handler: handleSetPlaybackSpeed },
  { name: 'lupi.set_camera_preset', description: 'Apply a named camera preset (top, side, front, iso, free).', handler: handleSetCameraPreset },
  { name: 'lupi.set_camera', description: 'Set camera position, target, and/or FOV directly.', handler: handleSetCamera },
  { name: 'lupi.fit_camera', description: 'Fit the camera to the loaded molecule bounds.', handler: handleFitCamera },
  { name: 'lupi.set_background', description: 'Set background preset, style, motion, and adjustments.', handler: handleSetBackground },
  { name: 'lupi.set_postprocess', description: 'Set the postprocess preset and intensity.', handler: handleSetPostprocess },
  { name: 'lupi.set_material', description: 'Set material preset, scene, intensity, and atom texture.', handler: handleSetMaterial },
  { name: 'lupi.set_lighting', description: 'Set lighting intensities, angles, and colors.', handler: handleSetLighting },
  { name: 'lupi.set_filter_shell', description: 'Set the filter shell shape, preset, opacity, and radius.', handler: handleSetFilterShell },
  { name: 'lupi.set_vector_field', description: 'Set the active vector field glyph layer.', handler: handleSetVectorField },
  { name: 'lupi.set_atom_visibility', description: 'Hide atom types or scale per-type radii.', handler: handleSetAtomVisibility },
  { name: 'lupi.add_annotation', description: 'Add an etched annotation to a specific atom.', handler: handleAddAnnotation },
  { name: 'lupi.remove_annotation', description: 'Remove an annotation by id.', handler: handleRemoveAnnotation },
  { name: 'lupi.encode_view_url', description: 'Serialize the current viewer state to a shareable URL.', handler: handleEncodeViewUrl },
  { name: 'lupi.export_asset', description: 'Render the active viewer as an inline PNG/JPEG/WebP image or deterministic GLB model asset.', handler: handleExportAsset },
  { name: 'lupi.reset_viewer', description: 'Reset the viewer to default state.', handler: handleResetViewer },
  { name: 'lupi.browse_collection', description: 'Page through a remote OMol25 collection and return source-coordinate load specs.', handler: handleBrowseCollection },
];

export const LUPI_MCP_TOOL_MAP = new Map(LUPI_MCP_TOOLS.map((t) => [t.name, t]));

export function listLupiMcpTools() {
  return MCP_TOOL_DEFINITIONS.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
}
