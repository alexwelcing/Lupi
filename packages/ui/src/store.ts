/**
 * LUPI - global viewer state (Zustand).
 *
 * URL-serializable: encode/decode full scene state into ?s= parameter
 * for shareable links that recreate the exact visualization.
 */

import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import type {
  Frame,
  Trajectory,
  ThermoData,
  ColormapName,
  ColorMode,
  BondStats,
  RenderArtifactKeyV1,
  RenderArtifactSpecV1,
  RenderDeliveryV1,
  RendererFingerprintV1,
  RenderSpecIdV1,
} from '@atlas/core';
import type { NistCatalogEntry } from '@atlas/nist';
import type { FlythroughSequence, FlythroughKeyframe } from './flythrough';
import type { MolecularMeasurement, MeasurementTool } from './measurements';
import { COLOR_SCHEMES, pickInitialScheme, type ColorSchemeId, type AtomColorSource } from './coloring';
import type { BondProfile } from '@atlas/core/bonds';
import type { BondsUpdateDetail } from '@atlas/scene';
import { MATERIAL_SCENES, getScene, DEFAULT_SCENE_ID } from '@atlas/scene/materials';
import { lookForInkStyle, sceneLookPatch } from './sceneLooks';
import { sanitizeEffectOverrides, type EffectOverrides } from './postprocess/controls';
import {
  hasAngstromDistances,
  hasCompleteElementMapping,
  resolveTypeDisplayRadius,
} from '@atlas/core';
import {
  fitPerspectiveCameraToBounds,
  maxRenderedAtomRadius,
  type CameraVector3,
  type PerspectiveCameraFitResult,
} from './cameraFit';

/** A pinned text annotation tied to a specific atom by index in the
 *  current frame. Persists across frame changes; if the atom moves, the
 *  label moves with it (the AnnotationsLayer reads the latest position). */
export interface Annotation {
  id: string;
  atomIndex: number;
  text: string;
  /** ISO timestamp — used for stable ordering and "newest" hero treatment. */
  createdAt: number;
}

/** A knowledge label anchored to a 3D position rather than an atom index.
 *  These come from a gallery entry's labels file (e.g. cluster centroids
 *  and named nodes) so the viewer can display exact semantic names on top of the
 *  molecular view. Unlike user annotations, they belong to the loaded asset
 *  and are cleared/replaced on every file load. */
export interface KnowledgeLabel {
  id: string;
  kind: 'sphere' | 'node' | string;
  text: string;
  detail?: string;
  sphereId?: string;
  sphereIndex?: number;
  atomIndex?: number;
  nodeKind?: string;
  /** Original knowledge-graph node id (path) when available. */
  nodeId?: string;
  /** Number of edges connected to this node. */
  degree?: number;
  /** Salience score used to throttle default label density.
   *  sphere=2, project/repo/skill=1, everything else=0. */
  salience?: number;
  /** Neighbor atom indices (0-based) for graph navigation. */
  neighbors?: number[];
  position: [number, number, number];
}

/** Visual presentation modes for annotations. Each is a distinct R3F/drei
 *  technique applied to the same underlying data so the user can compare
 *  styles without re-authoring the labels themselves.
 *
 *  - `tag`     : drei `<Html>` frosted-glass card + SVG leader line. Most readable.
 *  - `glyph`   : drei `<Text>` SDF floating directly above the atom, billboarded.
 *  - `halo`    : a 3D ring of text characters orbiting the atom in world space.
 *  - `etched`  : text rasterized to a texture, sampled inside the atom impostor
 *                shader, modulating albedo so it reads as engraved into the surface. */
export type LabelStyle = 'tag' | 'glyph' | 'halo' | 'etched';
export type FilterShellShape = 'off' | 'sphere' | 'cube';
export type FilterShellPreset = 'haze' | 'cryo' | 'prism' | 'graphite';
export type BackgroundBackdropShape = 'dome' | 'sphere' | 'cube';
export type BackgroundBackdropPattern = 'image' | 'plain' | 'grid';
export type ViewerControlMode = 'molecule' | 'scene' | 'export';
/** The Illustrate look's shading: off (lit), flat colour, hatched, engraved, halftone dots or chalk (scene tsl/inkLook.ts). */
export type InkStyle = 'off' | 'flat' | 'hatch' | 'engrave' | 'halftone' | 'chalk';

/** Each ink shading's letter in the `s=` state and the `ink=` short link (f and h since the first links). */
export const INK_STYLE_LETTERS = { flat: 'f', hatch: 'h', engrave: 'e', halftone: 'd', chalk: 'c' } as const satisfies Record<Exclude<InkStyle, 'off'>, string>;

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

function sanitizeHexColor(value: string, fallback = '#1edce0') {
  return isHexColor(value) ? value : fallback;
}

function sanitizeElementColorOverrides(value: unknown): Record<number, string> {
  if (!value || typeof value !== 'object') return {};
  const next: Record<number, string> = {};
  for (const [key, color] of Object.entries(value as Record<string, unknown>)) {
    const atomicNumber = Number(key);
    if (!Number.isInteger(atomicNumber) || atomicNumber < 1 || atomicNumber > 255 || !isHexColor(color)) continue;
    next[atomicNumber] = color;
  }
  return next;
}

function sanitizeFilterShellShape(value: unknown): FilterShellShape {
  if (value === 'sphere' || value === 'cube' || value === 'off') return value;
  return value === 'box' ? 'cube' : 'off';
}

function sanitizeFilterShellPreset(value: unknown): FilterShellPreset {
  return value === 'haze' || value === 'cryo' || value === 'prism' || value === 'graphite'
    ? value
    : 'haze';
}

function sanitizeBackgroundBackdropShape(value: unknown): BackgroundBackdropShape {
  return value === 'sphere' || value === 'cube' || value === 'dome' ? value : 'dome';
}

function sanitizeBackgroundBackdropPattern(value: unknown): BackgroundBackdropPattern {
  return value === 'plain' || value === 'grid' || value === 'image' ? value : 'image';
}

function sanitizeAtomColorSource(value: unknown, fallback: AtomColorSource): AtomColorSource {
  return value === 'colormap' || value === 'element' ? value : fallback;
}

function sanitizeColorMode(value: unknown, fallback: ColorMode): ColorMode {
  return value === 'type' || value === 'property' || value === 'uniform' ? value : fallback;
}

function resolveUrlColorScheme(value: unknown, delta: Record<string, unknown>): ColorSchemeId {
  // Back-compat: 'family' was the prior id for the Colorway scheme.
  if (value === 'family') return 'colorway';
  if (typeof value === 'string' && value in COLOR_SCHEMES) return value as ColorSchemeId;
  if (delta.cm === 'property') return 'property';
  if (delta.cm === 'uniform') return 'uniform';
  if (delta.acs === 'colormap' || typeof delta.cmap === 'string') return 'colorway';
  return 'element';
}

function sanitizePostprocessPreset(value: unknown): AppState['postprocessPreset'] {
  return value === 'paper' || value === 'studio' || value === 'editorial' || value === 'cinematic' || value === 'diagram'
    ? value
    : 'studio';
}

export function sanitizeBondProfile(value: unknown): BondProfile {
  if (value === 'd' || value === 'distance') return 'distance';
  if (value === 'm' || value === 'molecular') return 'molecular';
  return 'auto';
}

export function sanitizeInkStyle(value: unknown): InkStyle {
  for (const [style, letter] of Object.entries(INK_STYLE_LETTERS)) {
    if (value === letter || value === style) return style as InkStyle;
  }
  return 'off';
}

function sanitizeMaterialPreset(value: unknown): AppState['materialPreset'] {
  return value === 'default' || value === 'matte' || value === 'metallic' || value === 'glass' || value === 'plastic' || value === 'transmission'
    ? value
    : 'default';
}

function sanitizeMaterialScene(value: unknown): string {
  return typeof value === 'string' && MATERIAL_SCENES.some(scene => scene.id === value)
    ? value
    : DEFAULT_SCENE_ID;
}

export function sanitizeEnvironmentPreset(value: unknown): AppState['environmentPreset'] {
  // Legacy saved views / share URLs may still carry the retired 'apartment'
  // room HDRI; it maps onto its replacement, the procedural softbox studio.
  if (value === 'apartment') return 'softbox';
  return value === 'city' || value === 'studio' || value === 'dawn' || value === 'night' || value === 'warehouse' || value === 'forest' || value === 'softbox' || value === 'park' || value === 'none'
    ? value
    : 'studio';
}

function sanitizeNumberRange(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return fallback;
  return value;
}

function sanitizeIntegerRange(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

function sanitizeBinaryFlag(value: unknown, fallback: boolean): boolean {
  if (value === 0) return false;
  if (value === 1) return true;
  return fallback;
}

/** Prevent attacker-controlled URL coordinates from entering camera math. */
const URL_STATE_COORDINATE_CEILING = 1_000_000;
const URL_STATE_MAX_ENCODED_LENGTH = 65_536;

function sanitizeVec3(value: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) return fallback;
  if (!value.every(component => typeof component === 'number'
    && Number.isFinite(component)
    && Math.abs(component) <= URL_STATE_COORDINATE_CEILING)) return fallback;
  return [value[0], value[1], value[2]];
}

function sanitizeString(value: unknown, fallback: string, maxLength = 128): string {
  return typeof value === 'string' && value.length <= maxLength ? value : fallback;
}

const URL_COLORMAPS = new Set<ColormapName>([
  'viridis', 'inferno', 'coolwarm', 'plasma', 'magma', 'cividis', 'neon', 'sunset',
  'vaporwave', 'ocean', 'fire', 'ice', 'forest', 'cyberpunk', 'autumn', 'grayscale', 'turbo',
]);

function sanitizeColormap(value: unknown): ColormapName {
  return typeof value === 'string' && URL_COLORMAPS.has(value as ColormapName)
    ? value as ColormapName
    : 'viridis';
}

function sanitizeBackgroundStyle(value: unknown): AppState['backgroundStyle'] {
  return value === 'linear' || value === 'radial' || value === 'spotlight'
    ? value
    : DEFAULTS.backgroundStyle;
}

function sanitizeToneMapping(value: unknown): AppState['toneMapping'] {
  return value === 'none' || value === 'aces' || value === 'reinhard' || value === 'neutral' ? value : 'aces';
}

function sanitizeAtomTexture(value: unknown): AppState['atomTexture'] {
  return value === 'none' || value === 'scratched' || value === 'noise' ? value : 'none';
}

function sanitizeKnowledgeFilter(value: unknown): AppState['knowledgeLabelSearchFilter'] {
  return value === 'all' || value === 'text' || value === 'nodeId' || value === 'nodeKind' || value === 'sphereId'
    ? value
    : 'all';
}

function sanitizeStringArray(value: unknown, maxItems = 100, maxLength = 128): string[] {
  if (!Array.isArray(value) || value.length > maxItems) return [];
  return value.every(item => typeof item === 'string' && item.length <= maxLength) ? value : [];
}

export interface BondDataset {
  id: string;
  source: 'webgpu' | 'cpu' | 'file';
  label: string;
  timestamp: number;
  data?: {
    pairs: Int32Array;
    distances: Float32Array;
  };
}

export interface ExportRequest {
  type: 'image' | 'video' | 'glb' | 'usdz' | 'complete' | null;
  resolution?: { width: number; height: number; flexAspect?: boolean };
  format?: 'png' | 'jpeg' | 'webp' | 'mp4' | 'webm' | 'glb' | 'usdz';
  flythrough?: FlythroughSequence;
  transparent?: boolean;
  durationSeconds?: number;
  orbit?: boolean;
  cinematic?: boolean;
  baseName?: string;
  /** Finalized semantic render intent and identities for agent/browser exports. */
  artifactSpec?: RenderArtifactSpecV1;
  /** Transport policy is carried beside, and never folded into, artifact identity. */
  artifactDelivery?: RenderDeliveryV1;
  specId?: RenderSpecIdV1;
  rendererFingerprint?: RendererFingerprintV1;
  artifactKey?: RenderArtifactKeyV1;
  fileStream?: FileSystemWritableFileStream;
  /** Internal ownership signal: the mounted exporter has begun consuming this request. */
  onStart?: () => void;
  onComplete?: (
    success: boolean,
    blob?: Blob,
    filename?: string,
    failure?: ExportFailure,
  ) => void;
  /** Progress reporting for long exports (large 3D scenes). `phase` is a
   *  short human label ("bonds", "geometry", "encode"); done/total are
   *  phase-relative. Exporters may call this from any thread cadence. */
  onProgress?: (phase: string, done: number, total: number) => void;
  /** Instant Replay's clip: the camera and toys follow the clip's own clock (video only). */
  replay?: ReplayClipDriver;
  /**
   * An illustrative recording: display motion (the toys) keeps playing. Only
   * Instant Replay's clip sets it; it is labelled "Illustrative" in its frames
   * and is never an artifact.
   */
  illustrative?: boolean;
  /** Record this 2D canvas (each frame plus burned-in labels) instead of the viewer canvas (video only). */
  compositor?: VideoCompositor;
  /** Aborting it stops a recording in flight and discards it (onComplete(false), no warning). */
  signal?: AbortSignal;
  /** Recording progress, 0..1, once per drawn frame (video only). */
  onRecordProgress?: (fraction: number) => void;
}

/** Drives the camera (and anything else) through an Instant Replay clip. */
export interface ReplayClipDriver {
  /** Clip length (s). */
  duration: number;
  /** Before the first frame. */
  begin(): void;
  /** Place the camera (and the rig's target) at `seconds` into the clip. */
  drive(seconds: number, camera: import('three').Camera, target: import('three').Vector3 | null): void;
  /** After the last frame, or when the clip is abandoned. */
  end(): void;
}

/** Composes each recorded frame (the viewer canvas, then 2D labels) into its own canvas. */
export interface VideoCompositor {
  canvas: HTMLCanvasElement;
  /** Draw one frame; false when the viewer canvas gave nothing to draw. */
  draw(source: HTMLCanvasElement, seconds: number): boolean;
}

export interface ExportFailure {
  code: string;
  message: string;
  details?: Readonly<Record<string, string | number | boolean>>;
}

/** Visibility of a saved view. Public views are listed and indexed; unlisted
 *  views open from their link but stay out of listings and search engines. */
export type SavedViewVisibility = 'public' | 'unlisted';

/** The saved view currently shown in the viewer, when the route loaded one.
 *  Lets the Save panel offer "Update" instead of silently forking a copy. */
export interface ActiveSavedView {
  slug: string;
  title: string;
  ownerId: string;
  visibility: SavedViewVisibility;
}

export interface LoadedFile {
  name: string;
  size: number;
  trajectory: Trajectory;
  thermo: ThermoData | null;
  /** Validated Z1 reaction-path science attached by the gallery load path.
   *  Drives the SCIENCE command-deck section and switches NEB navigation to
   *  zero-based image indexing. Never adapted through LAMMPS thermo UI. */
  science?: import('./science/scienceBundle').ScienceViewerBundle;
  /** Spatial profile time series (LAMMPS `fix ave/chunk` outputs) loaded
   *  alongside the structure — temperature/density/velocity profiles from
   *  real research runs. Replayed in sync with trajectory playback. */
  profiles?: import('@atlas/parsers').ChunkProfileData[];
  sourceUrl?: string;
  /** Bounded same-origin featured response, retained for measurement verification. */
  featuredOmolXyz?: Blob;
  /** Visual playback cadence for files that expand sparse measured frames
   *  into viewer-only display frames. Scientific frame data remains in the
   *  artifact; this only controls how quickly the rendered trajectory flows. */
  playbackFrameRate?: number;
}

export interface EquilibriumSolveState {
  report: Record<string, unknown>;
  entryId: string;
  material: string;
  potential: string;
  offset: {
    strainPercent: number;
    displacementAngstrom: number;
    steps: number;
    frames: number;
  };
}

export interface AppState {
  // ─── File state ───
  file: LoadedFile | null;
  /** Optional comparison trajectory rendered as a translucent reference layer.
   *  This is viewer-only and is cleared whenever a normal dataset is loaded. */
  ghostFile: LoadedFile | null;
  loading: boolean;
  loadProgress: number;
  /** id of the gallery card whose dataset is loaded/loading (UI + E2E tracking). */
  activeCardId: string | null;
  error: string | null;
  /** Non-blocking renderer warning surfaced to the UI (e.g. the optional
   *  WebGPU bond accelerator failed or timed out, falling back to the CPU
   *  path). Distinct from `error`: the scene still renders. Audit findings:
   *  no-offline-fallback-webgpu-init. Null when there's nothing to surface. */
  rendererWarning: string | null;
  /** New off-screen frames in the existing sparse array, for the buffer readout. */
  prefetchRevision: number;
  streamingTelemetry: {
    bytesTransferred: number;
    cacheHits: number;
    cacheMisses: number;
    cacheSize: number;
  } | null;

  // ─── Visualization ───
  frame: number;
  /** The directorial color choice. Drives atomColorMode / atomColorSource
   *  via setColorScheme. Smart-defaulted on file load. */
  colorScheme: ColorSchemeId;
  /** Source of per-type colors when atomColorMode === 'type'. Set by the
   *  scheme but exposed independently so power users can override. */
  atomColorSource: AtomColorSource;
  colorMode: ColorMode;
  colorProperty: string | null;
  colormap: ColormapName;
  uniformAtomColor: string;
  elementColorOverrides: Record<number, string>;
  propRange: [number, number];

  // ─── Vector glyphs (forces / velocities) ───
  /** Vector-field id to draw as per-atom arrows ('f', 'v', ...). Null = off.
   *  Ids come from detectFrameVectorFields on the loaded frame's properties. */
  vectorField: string | null;
  /** User length multiplier on top of the p95 auto-scale. */
  vectorScale: number;
  /** Fraction of atoms drawn as glyphs, (0, 1]. Strided deterministically. */
  vectorDensity: number;

  // ─── Display ───
  showCell: boolean;
  showAxes: boolean;
  showBonds: boolean;
  /** Hard upper-cap on bond length (Å). Auto-derived per-frame from
   *  `2·max(r_cov) + bondTolerance + slack` so the spatial-hash cell size
   *  always covers what the element-aware filter would accept. Kept in the
   *  store for URL round-tripping, but the slider no longer drives it
   *  directly — `bondTolerance` is the user-facing knob. */
  bondCutoff: number;
  /** Element-aware tolerance (Å) added on top of `r_cov(A) + r_cov(B)` when
   *  deciding whether two atoms are bonded. This is now the slider's value:
   *  raising it loosens every per-pair cutoff at once, lowering it tightens
   *  them. 0.45 Å is the default Cordero-pair slack and matches the
   *  worker's previous hard-coded value. */
  bondTolerance: number;
  bondColorMode: 'type' | 'length' | 'energy' | 'screening';
  /** Computed bond-length statistics for the current frame (histogram,
   *  percentiles, per-type-pair breakdown). Null until analysis runs;
   *  consumed by the Bond Topology analysis panel. */
  bondStats: BondStats | null;
  /** How the bond cutoff is chosen: 'manual' uses bondCutoff directly,
   *  'percentile' derives it from bondPercentileRange via applyPercentileCutoff. */
  bondThresholdMode: 'manual' | 'percentile';
  /** [lower, upper] percentile bounds (0–100) for percentile thresholding. */
  bondPercentileRange: [number, number];
  /** Snap bondCutoff to the first minimum of the bond-length histogram. */
  grDrivenCutoff: boolean;
  /** Render delocalized electron-density filaments instead of discrete bonds. */
  filamentMode: boolean;
  /** Fade bonds geometrically screened by a third atom (MEAM-style). */
  meamScreening: boolean;
  /** Use the WebGPU compute pipeline for bond detection. Falls back to the
   *  CPU spatial-hash worker when WebGPU is unavailable or init fails. */
  useGpuBonds: boolean;
  /** Live status of the GPU pipeline. Drives the HUD and the fallback UI. */
  gpuBondsStatus: 'idle' | 'ready' | 'unsupported';
  /** Backend that produced the most recent bond pairs. 'none' until first
   *  detection completes. Drives the dev HUD; not used by render path. */
  bondSource: 'cpu' | 'gpu' | 'none';
  /** Bond count from the most recent detection — for HUD + telemetry.
   *  Covalent plus coordination; ionic contacts are not bonds. */
  lastBondCount: number;
  /** The drawn layer's recipe, kinds and evidence (null until it reports). */
  lastBondDetail: BondsUpdateDetail | null;
  /** Bond rule: 'auto' (molecular where the file declares chemistry),
   *  'distance' or 'molecular'. URL `brp` = 'd' | 'm', omitted for auto. */
  bondProfile: BondProfile;
  /** Draw the molecular recipe's dotted ionic contacts. URL `bco` = 0 when off. */
  showBondContacts: boolean;
  
  // ─── Bond Registry (Phase 3) ───
  bondRegistry: Record<string, BondDataset>;
  activeBondDataset: string | null;
  atomScale: number;
  backgroundPreset: string;
  backgroundStyle: 'linear' | 'radial' | 'spotlight';
  backgroundMotionPaused: boolean;
  backgroundMotionSpeed: number;
  backgroundOpacity: number;
  backgroundBrightness: number;
  backgroundSaturation: number;
  backgroundContrast: number;
  backgroundYawDegrees: number;
  backgroundPitchDegrees: number;
  backgroundBackdropShape: BackgroundBackdropShape;
  backgroundBackdropPattern: BackgroundBackdropPattern;
  backgroundBackdropRadius: number;
  filterShellShape: FilterShellShape;
  filterShellPreset: FilterShellPreset;
  filterShellOpacity: number;
  filterShellRadius: number;
  environmentPreset: 'city' | 'studio' | 'dawn' | 'night' | 'warehouse' | 'forest' | 'softbox' | 'park' | 'none';
  materialPreset: 'default' | 'matte' | 'metallic' | 'glass' | 'plastic' | 'transmission';
  /** Active material scene ID. Scenes coordinate material + lighting + env
   *  + post into a holistic authored look. */
  materialScene: string;
  /** 0 = pure per-element identity, 1 = full preset override. Scenes set
   *  this; user can refine with a slider. */
  materialIntensity: number;

  // ─── Lighting & Texture ───
  ambientLightIntensity: number;
  dirLightIntensity: number;
  /** Rim / backlight intensity. Adds a backlit edge for depth separation. */
  rimLightIntensity: number;
  atomTexture: 'none' | 'scratched' | 'noise';
  surfaceRoughness: number;
  surfacePolish: number;
  surfaceClearcoat: number;
  keyLightAzimuth: number;
  keyLightElevation: number;
  fillLightAzimuth: number;
  fillLightElevation: number;
  rimLightAzimuth: number;
  rimLightElevation: number;
  fillLightColor: string;
  rimLightColor: string;

  // ─── Effects ───
  /** Active postprocess preset. The renderer reads this. Individual ssao /
   *  bloom / dof flags below are legacy and no longer drive rendering — they
   *  remain for MobileHUD and AnomalyTracker which read them. */
  postprocessPreset: 'paper' | 'studio' | 'editorial' | 'cinematic' | 'diagram';
  /** 0..2 — scales the active preset's effect strengths. 0 disables all
   *  effects (preset still selected); 1 = preset's authored values. */
  postprocessIntensity: number;
  /** Live, shareable fine controls, scoped to the selected effect recipe. */
  effectOverrides: EffectOverrides | null;
  /** Device-local opt-in; never imposed on a recipient of a shared view. */
  fullSceneEffects: boolean;
  /**
   * The Illustrate look: toon fills and ink outlines on the impostors
   * ('flat' colour, 'hatch'ed, 'engrave'd lines, 'halftone' dots or
   * 'chalk' on the dark plate), or 'off' for the lit Specimen surface.
   * A Look, not toy motion: shared, saved and exported like any look.
   */
  inkStyle: InkStyle;
  /** Ink line weight multiplier (0.4–2.5, 1 = the house weight). */
  inkWeight: number;
  /** 0..1 — when colorScheme is 'property', atoms with high property values
   *  emit additional light proportional to value × this strength × the
   *  colormap-mapped color. Reads as "this atom is doing something." */
  propertyEmissionStrength: number;
  ssao: boolean;
  ssaoIntensity: number;
  bloom: boolean;
  bloomIntensity: number;
  dof: boolean;
  autoDepthOfField: boolean;
  dofFocus: number;
  toneMapping: 'none' | 'aces' | 'reinhard' | 'neutral';
  antialiasing: 'none' | 'fxaa' | 'msaa4x' | 'smaa';

  // ─── Playback ───
  playing: boolean;
  playbackSpeed: number;
  loopMode: 'loop' | 'bounce' | 'once';
  /** Science (NEB) playback: false = smooth interpolated display (default), true = discrete image stepping. */
  scienceDiscretePlayback: boolean;

  // ─── Camera ───
  cameraPosition: [number, number, number];
  cameraTarget: [number, number, number];
  cameraFov: number;
  /** Runtime-only aspect reported by the mounted R3F viewer Canvas. */
  cameraViewportAspect: number;
  cameraPreset: 'free' | 'front' | 'side' | 'top' | 'iso';

  // ─── Viewport Modes ───
  viewportMode: 'standard' | 'chronos' | 'volcanic';

  // ─── Publication ───
  showScaleBar: boolean;
  colorblindMode: boolean;

  // ─── UI ───
  activePanel: 'studio' | 'export' | 'flythrough' | 'telemetry' | 'science' | 'equilibrium' | 'mlipLongRun' | 'elements' | 'settings' | null;
  /** Sign-in callout visibility. Defaults CLOSED — the app never auto-prompts
   *  anonymous visitors to sign up; opened only by an explicit user action. */
  authPromptOpen: boolean;
  activeSavedView: ActiveSavedView | null;
  savedViewsLibraryOpen: boolean;
  /** Active studio deck inside the studio panel (molecule/scene/export). */
  studioDeck: ViewerControlMode | null;
  /** Camera preset popover open state. */
  viewMenuOpen: boolean;
  /** Study-lens overlay open state. */
  studyLensOpen: boolean;
  /** Landing-page molecule configurator state for the on-page MCP demo. */
  configuratorOpen: boolean;
  configuratorSeed: string | null;
  /** Run configurator seeded from the Elements explorer. The modal that
   *  consumes this state lands in a later phase. */
  runConfiguratorOpen: boolean;
  runConfiguratorSeed: { elements?: string[] } | null;
  /** Remember whitelisted viewer settings (the URL-delta key set) on this
   *  device via localStorage. Default ON; toggled from the Settings panel. */
  persistSettings: boolean;
  settingsStorageFailed: boolean;
  activeProfile: 'publication' | 'neon' | 'cinematic' | 'raw' | null;
  equilibriumSolve: EquilibriumSolveState | null;

  // ─── NIST IPR potential browser ───
  nistCatalog: NistCatalogEntry[] | null;
  activePotentialId: string | null;
  showStats: boolean;
  showThermo: boolean;

  // ─── Hover ───
  hoveredAtom: number | null;
  selectedAtoms: number[];

  // ─── Coordinate measurements ───
  /** Active click tool. The completed measurement remains visible when the
   * tool is turned off so inspection does not destroy evidence. */
  measurementTool: MeasurementTool;
  /** Endpoint armed for the next canvas tap; not persisted. */
  measurementTarget: number | null;
  /** Atom references plus capture-frame provenance. Values are recomputed
   * from the active frame; measured numbers are never stored as source data. */
  measurement: MolecularMeasurement | null;
  measurementLinkError: boolean;
  setMeasurementTool: (tool: MeasurementTool) => void;
  setMeasurement: (measurement: MolecularMeasurement | null) => void;

  // ─── Annotations ───
  // Pinned text labels anchored to specific atom indices. The user can
  // create them by clicking an atom + adding text; multiple distinct
  // visual styles (tag/glyph/halo/etched) are selected globally so the
  // user can flex the same data through different presentation modes.
  annotations: Annotation[];
  labelStyle: LabelStyle;
  addAnnotation: (atomIndex: number, text: string) => void;
  removeAnnotation: (id: string) => void;
  clearAnnotations: () => void;
  setLabelStyle: (style: LabelStyle) => void;

  // ─── Knowledge labels ───
  // Semantic labels tied to the loaded molecule (e.g. cluster names and key
  // node names from a gallery entry's labels file).
  knowledgeLabels: KnowledgeLabel[];
  knowledgeLabelKinds: Set<string>;
  showKnowledgeLabels: boolean;
  /** Minimum salience required for a node label to render by default.
   *  Sphere labels always render. Hover always reveals the hovered node. */
  knowledgeLabelThreshold: number;
  /** Maximum labels to render at once (distance-culled + salience). */
  knowledgeLabelMaxCount: number;
  /** Camera distance beyond which labels are hidden (world units). */
  knowledgeLabelCullDistance: number;
  /** Show a small HUD with label count and frame time. */
  showLabelPerfHud: boolean;
  /** Current search query string for knowledge labels. */
  knowledgeLabelSearchQuery: string;
  /** Filter mode: 'all' | 'text' | 'nodeId' | 'nodeKind' | 'sphereId'. */
  knowledgeLabelSearchFilter: 'all' | 'text' | 'nodeId' | 'nodeKind' | 'sphereId';
  /** Set of pinned knowledge-label ids (persisted in saved views). */
  pinnedKnowledgeLabelIds: Set<string>;
  setKnowledgeLabels: (labels: KnowledgeLabel[]) => void;
  clearKnowledgeLabels: () => void;
  setShowKnowledgeLabels: (show: boolean) => void;
  setKnowledgeLabelThreshold: (threshold: number) => void;
  setKnowledgeLabelMaxCount: (count: number) => void;
  setKnowledgeLabelCullDistance: (dist: number) => void;
  setShowLabelPerfHud: (show: boolean) => void;
  toggleKnowledgeLabelKind: (kind: string) => void;

  /** Atom indices to highlight as neighbors of the hovered/selected atom. */
  highlightedNeighbors: Set<number>;
  setHighlightedNeighbors: (neighbors: Set<number>) => void;
  /** Whether to persist neighbor highlighting for the selected atom. */
  showNeighbors: boolean;
  setShowNeighbors: (show: boolean) => void;

  // ─── HERDR integration ───
  /** Set of node IDs that have open HERDR tasks. */
  herdrTaskNodeIds: Set<string>;
  /** Whether HERDR task creation is enabled. */
  herdrEnabled: boolean;
  setHerdrEnabled: (enabled: boolean) => void;
  addHerdrTaskNode: (nodeId: string) => void;
  removeHerdrTaskNode: (nodeId: string) => void;

  // ─── Atom visibility ───
  hiddenAtomTypes: Set<number>;
  atomTypeScales: Record<number, number>; // per-type scale overrides

  // ─── Anomalies ───
  anomalyTracking: boolean;

  // ─── Streaming (Two-Phase Loading) ───
  streamingProgress: number;
  isStreamingFrames: boolean;
  fullTrajectoryReady: boolean;
  /** Within-frame streaming: how many atoms of `file.trajectory.frames[0]`
   *  have been populated so far. The streaming parser pre-allocates the
   *  full TypedArrays (sized to `frame.natoms`) but only fills indices
   *  [0, loadedAtomCount). The renderer reads this to clamp its upload
   *  upper bound — the unfilled tail is uninitialized memory and must
   *  not render, or atoms appear at the origin until streaming catches up.
   *
   *  When non-streaming, this stays equal to frame.natoms so consumers
   *  can ignore the field. Cleared back to 0 on `clearFile` and re-set
   *  by the streaming load path. */
  loadedAtomCount: number;
  // ─── Export Pipeline ───
  exportRequest: ExportRequest;
  triggerExport: (req: Partial<ExportRequest>) => void;
  clearExportRequest: () => void;

  // ─── Flythrough ───
  flythrough: FlythroughSequence | null;
  flythroughPreview: boolean;
  flythroughTime: number;
  setFlythrough: (seq: FlythroughSequence | null) => void;
  setFlythroughPreview: (active: boolean) => void;
  setFlythroughTime: (time: number) => void;
  addFlythroughKeyframe: (kf: FlythroughKeyframe) => void;
  removeFlythroughKeyframe: (index: number) => void;
  updateFlythroughKeyframe: (index: number, patch: Partial<FlythroughKeyframe>) => void;
  setFlythroughLoop: (loop: boolean) => void;

  // ─── Actions: Camera ───
  setCameraState: (position: [number, number, number], target: [number, number, number]) => void;
  setCameraPreset: (preset: AppState['cameraPreset']) => void;
  setCameraViewportAspect: (aspect: number) => void;
  setShowScaleBar: (show: boolean) => void;
  setColorblindMode: (enabled: boolean) => void;
  setViewportMode: (mode: AppState['viewportMode']) => void;

  // ─── Actions ───
  setFile: (file: LoadedFile | null, options?: {
    initialShowBonds?: boolean;
    preserveStreamingTelemetry?: boolean;
  }) => void;
  setGhostFile: (file: LoadedFile | null) => void;
  /** Attach output-file sidecars (thermo tables, ave/chunk profiles) to the
   *  already-loaded file WITHOUT re-running scene directives or resetting
   *  playback — used when outputs arrive alongside or after the structure. */
  attachFileSidecars: (sidecars: {
    thermo?: import('@atlas/core/types').ThermoData | null;
    profiles?: import('@atlas/parsers').ChunkProfileData[];
  }) => void;
  setLoading: (loading: boolean, progress?: number) => void;
  setActiveCardId: (id: string | null) => void;
  setError: (error: string | null) => void;
  setRendererWarning: (warning: string | null) => void;
  setStreamingTelemetry: (stats: AppState['streamingTelemetry']) => void;
  setFrame: (frame: number) => void;
  nextFrame: () => void;
  prevFrame: () => void;
  togglePlay: () => void;
  setPlaybackSpeed: (speed: number) => void;
  setLoopMode: (mode: AppState['loopMode']) => void;
  setScienceDiscretePlayback: (discrete: boolean) => void;
  setColorScheme: (id: ColorSchemeId) => void;
  setAtomColorSource: (src: AtomColorSource) => void;
  setColorMode: (mode: ColorMode) => void;
  setColorProperty: (prop: string | null) => void;
  setColormap: (map: ColormapName) => void;
  setVectorField: (fieldId: string | null) => void;
  setVectorScale: (scale: number) => void;
  setVectorDensity: (density: number) => void;
  setUniformAtomColor: (color: string) => void;
  setElementColorOverride: (atomicNumber: number, color: string) => void;
  resetElementColorOverride: (atomicNumber: number) => void;
  resetElementColorOverrides: () => void;
  setAnomalyTracking: (tracking: boolean) => void;
  setPostprocessPreset: (id: AppState['postprocessPreset']) => void;
  setPostprocessIntensity: (v: number) => void;
  setPropertyEmissionStrength: (v: number) => void;
  setInkStyle: (style: InkStyle) => void;
  toggleSSAO: () => void;
  toggleBloom: () => void;
  toggleDOF: () => void;
  toggleAutoDOF: () => void;
  setSSAOIntensity: (v: number) => void;
  setBloomIntensity: (v: number) => void;
  setDOFFocus: (v: number) => void;
  setToneMapping: (mode: 'none' | 'aces' | 'reinhard' | 'neutral') => void;
  toggleCell: () => void;
  toggleAxes: () => void;
  toggleBonds: () => void;
  setBondCutoff: (cutoff: number) => void;
  setBondTolerance: (tolerance: number) => void;
  setBondColorMode: (mode: AppState['bondColorMode']) => void;
  setBondStats: (stats: BondStats | null) => void;
  setBondThresholdMode: (mode: AppState['bondThresholdMode']) => void;
  setBondPercentileRange: (range: [number, number]) => void;
  applyPercentileCutoff: () => void;
  toggleGrDrivenCutoff: () => void;
  toggleFilamentMode: () => void;
  toggleMeamScreening: () => void;
  setUseGpuBonds: (v: boolean) => void;
  setGpuBondsStatus: (status: AppState['gpuBondsStatus']) => void;
  reportBondsUpdate: (source: AppState['bondSource'], count: number, detail?: BondsUpdateDetail) => void;
  setBondProfile: (profile: BondProfile) => void;
  setShowBondContacts: (show: boolean) => void;
  registerBondDataset: (dataset: BondDataset) => void;
  setActiveBondDataset: (id: string | null) => void;
  setAtomScale: (scale: number) => void;
  setBackgroundPreset: (preset: string) => void;
  setBackgroundStyle: (style: AppState['backgroundStyle']) => void;
  setBackgroundMotionPaused: (paused: boolean) => void;
  setBackgroundMotionSpeed: (speed: number) => void;
  setBackgroundOpacity: (opacity: number) => void;
  setBackgroundBrightness: (brightness: number) => void;
  setBackgroundSaturation: (saturation: number) => void;
  setBackgroundContrast: (contrast: number) => void;
  setBackgroundYawDegrees: (degrees: number) => void;
  setBackgroundPitchDegrees: (degrees: number) => void;
  setBackgroundBackdropShape: (shape: BackgroundBackdropShape) => void;
  setBackgroundBackdropPattern: (pattern: BackgroundBackdropPattern) => void;
  setBackgroundBackdropRadius: (radius: number) => void;
  resetBackgroundAdjustments: () => void;
  setFilterShellShape: (shape: FilterShellShape) => void;
  setFilterShellPreset: (preset: FilterShellPreset) => void;
  setFilterShellOpacity: (opacity: number) => void;
  setFilterShellRadius: (radius: number) => void;
  setEnvironmentPreset: (preset: 'city' | 'studio' | 'dawn' | 'night' | 'warehouse' | 'forest' | 'softbox' | 'park' | 'none') => void;
  setMaterialPreset: (preset: 'default' | 'matte' | 'metallic' | 'glass' | 'plastic' | 'transmission') => void;
  setMaterialScene: (sceneId: string) => void;
  setMaterialIntensity: (v: number) => void;
  applyMaterialScene: (sceneId: string) => void;
  setAmbientLightIntensity: (val: number) => void;
  setDirLightIntensity: (val: number) => void;
  setRimLightIntensity: (val: number) => void;
  setAtomTexture: (tex: 'none' | 'scratched' | 'noise') => void;
  setSurfaceRoughness: (val: number) => void;
  setSurfacePolish: (val: number) => void;
  setSurfaceClearcoat: (val: number) => void;
  setKeyLightAzimuth: (val: number) => void;
  setKeyLightElevation: (val: number) => void;
  setFillLightAzimuth: (val: number) => void;
  setFillLightElevation: (val: number) => void;
  setRimLightAzimuth: (val: number) => void;
  setRimLightElevation: (val: number) => void;
  setFillLightColor: (val: string) => void;
  setRimLightColor: (val: string) => void;
  setActivePanel: (panel: AppState['activePanel']) => void;
  setStudioDeck: (studioDeck: ViewerControlMode | null) => void;
  setViewMenuOpen: (viewMenuOpen: boolean) => void;
  setStudyLensOpen: (studyLensOpen: boolean) => void;
  toggleViewMenu: () => void;
  toggleStudyLens: () => void;
  setAuthPromptOpen: (open: boolean) => void;
  setActiveSavedView: (view: ActiveSavedView | null) => void;
  setSavedViewsLibraryOpen: (open: boolean) => void;
  fitCameraView: () => void;
  openConfigurator: (seed?: string) => void;
  closeConfigurator: () => void;
  openRunConfigurator: (seed?: { elements?: string[] }) => void;
  closeRunConfigurator: () => void;
  setPersistSettings: (on: boolean) => void;
  resetSettings: () => void;
  setEquilibriumSolve: (state: EquilibriumSolveState | null) => void;
  setNistCatalog: (catalog: NistCatalogEntry[] | null) => void;
  setActivePotentialId: (id: string | null) => void;
  clearFile: () => void;
  reset: () => void;
  setHoveredAtom: (atom: number | null) => void;
  setSelectedAtoms: (atoms: number[] | ((prev: number[]) => number[])) => void;
  toggleAtomType: (type: number) => void;
  showAllAtomTypes: () => void;
  soloAtomType: (type: number) => void;
  setAtomTypeScale: (type: number, scale: number) => void;
  resetAtomTypeScales: () => void;
  encodeToURL: () => string;
  decodeFromURL: (params: string) => void;
  applyVisualProfile: (profileId: 'publication' | 'neon' | 'cinematic' | 'raw') => void;

  // ─── Streaming Actions ───
  appendFrames: (frames: Frame[]) => void;
  setStreamingProgress: (p: number) => void;
  setFullTrajectoryReady: (ready: boolean) => void;
  /** Update the within-frame loaded-atom count. Called by the streaming
   *  parser after each chunk lands; read by AtomsOptimized to clamp the
   *  upload upper bound. Setter is intentionally direct (no merging or
   *  clamping) — the streaming pipeline owns this value. */
  setLoadedAtomCount: (count: number) => void;
}

function cameraPresetDirection(preset: AppState['cameraPreset']): CameraVector3 {
  switch (preset) {
    case 'side':
      return [1, 0, 0];
    case 'top':
      return [0, 1, 0];
    case 'iso':
      return [1, 1, 1];
    case 'front':
    case 'free':
    default:
      return [0, 0, 1];
  }
}

function fitCameraForState(
  state: AppState,
  directionOverride?: CameraVector3,
  typeDomain?: ReadonlySet<number>,
): PerspectiveCameraFitResult | null {
  if (!state.file) return null;
  const bounds = state.file.trajectory.globalBounds;
  const frame = state.file.trajectory.frames[state.frame]
    ?? state.file.trajectory.frames[0];
  const target: CameraVector3 = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];
  const cameraTarget = directionOverride ? target : state.cameraTarget;
  const cameraPosition: CameraVector3 = directionOverride
    ? [
        target[0] + directionOverride[0],
        target[1] + directionOverride[1],
        target[2] + directionOverride[2],
      ]
    : state.cameraPosition;

  return fitPerspectiveCameraToBounds({
    bounds,
    cameraPosition,
    cameraTarget,
    verticalFovDegrees: state.cameraFov,
    viewportAspect: state.cameraViewportAspect,
    atomRadius: maxRenderedAtomRadius(frame, state.atomScale, state.atomTypeScales, typeDomain),
    enclosingRadius: state.filterShellShape !== 'off' && state.filterShellOpacity > 0
      ? Math.max(4, Math.hypot(...bounds.max.map((value, index) => value - bounds.min[index])) * .58)
        * state.filterShellRadius * (state.filterShellShape === 'cube' ? Math.sqrt(3) : 1)
      : 0,
    fallbackDirection: directionOverride ?? cameraPresetDirection(state.cameraPreset),
  });
}

const DEFAULTS = {
  file: null,
  ghostFile: null as LoadedFile | null,
  loading: false,
  loadProgress: 0,
  activeCardId: null,
  error: null,
  rendererWarning: null,
  prefetchRevision: 0,
  streamingTelemetry: null,
  frame: 0,
  colorScheme: 'element' as ColorSchemeId,
  atomColorSource: 'element' as AtomColorSource,
  colorMode: 'type' as ColorMode,
  colorProperty: null,
  colormap: 'viridis' as ColormapName,
  uniformAtomColor: '#1edce0',
  elementColorOverrides: {},
  propRange: [0, 1] as [number, number],
  vectorField: null as string | null,
  vectorScale: 1.0,
  vectorDensity: 1.0,
  showCell: true,
  showAxes: true,
  showBonds: false,
  bondCutoff: 3.2,
  bondTolerance: 0.45,
  bondColorMode: 'type' as const,
  bondStats: null as BondStats | null,
  bondThresholdMode: 'manual' as const,
  bondPercentileRange: [0, 95] as [number, number],
  grDrivenCutoff: false,
  filamentMode: false,
  meamScreening: false,
  // Default ON: WebGPU bond detection has graceful CPU-worker fallback when
  // unsupported. Treating it as the primary path simplifies the user's first
  // experience — no toggle hunt for "why are bonds slow on my machine".
  useGpuBonds: true,
  gpuBondsStatus: 'idle' as const,
  bondSource: 'none' as const,
  lastBondCount: 0,
  lastBondDetail: null as BondsUpdateDetail | null,
  bondProfile: 'auto' as BondProfile,
  showBondContacts: true,
  
  // ─── Bond Registry ───
  bondRegistry: {} as Record<string, BondDataset>,
  activeBondDataset: null as string | null,
  atomScale: 1.0,
  // The home page's dark sage plate (BG_PRESETS['sage-plate']).
  backgroundPreset: 'sage-plate',
  backgroundStyle: 'radial' as const,
  backgroundMotionPaused: false,
  backgroundMotionSpeed: 1.0,
  backgroundOpacity: 1.0,
  backgroundBrightness: 1.0,
  backgroundSaturation: 1.0,
  backgroundContrast: 1.0,
  backgroundYawDegrees: 0,
  backgroundPitchDegrees: 0,
  backgroundBackdropShape: 'dome' as BackgroundBackdropShape,
  backgroundBackdropPattern: 'image' as BackgroundBackdropPattern,
  backgroundBackdropRadius: 5,
  filterShellShape: 'off' as FilterShellShape,
  filterShellPreset: 'haze' as FilterShellPreset,
  filterShellOpacity: 0.24,
  filterShellRadius: 1.08,
  environmentPreset: 'studio' as const,
  materialPreset: 'default' as const,
  materialScene: DEFAULT_SCENE_ID,
  materialIntensity: 0.0,

  ambientLightIntensity: 0.5,
  dirLightIntensity: 1.5,
  rimLightIntensity: 0.3,
  atomTexture: 'none' as const,
  surfaceRoughness: 0.0,
  surfacePolish: 0.0,
  surfaceClearcoat: 0.0,
  keyLightAzimuth: 40,
  keyLightElevation: 45,
  fillLightAzimuth: -120,
  fillLightElevation: 10,
  rimLightAzimuth: 160,
  rimLightElevation: 30,
  fillLightColor: '#8888ff',
  rimLightColor: '#ffffff',

  // ─── Effects Defaults ───
  postprocessPreset: 'studio' as const,
  postprocessIntensity: 1.0,
  effectOverrides: null as EffectOverrides | null,
  fullSceneEffects: false,
  inkStyle: 'off' as InkStyle,
  inkWeight: 1,
  propertyEmissionStrength: 0.6,
  ssao: true,
  ssaoIntensity: 0.65,
  bloom: true,
  bloomIntensity: 0.15,
  dof: false,
  autoDepthOfField: false,
  dofFocus: 50,
  toneMapping: 'aces' as const,
  antialiasing: 'smaa' as const,
  playing: false,
  playbackSpeed: 1.0,
  loopMode: 'loop' as const,
  scienceDiscretePlayback: false,
  cameraPosition: [0, 0, 50] as [number, number, number],
  cameraTarget: [0, 0, 0] as [number, number, number],
  cameraFov: 50,
  cameraViewportAspect: Number.NaN,
  cameraPreset: 'free' as const,
  showScaleBar: true,
  colorblindMode: false,
  activePanel: null,
  authPromptOpen: false,
  activeSavedView: null,
  savedViewsLibraryOpen: false,
  studioDeck: null,
  viewMenuOpen: false,
  studyLensOpen: false,
  configuratorOpen: false,
  configuratorSeed: null,
  runConfiguratorOpen: false,
  runConfiguratorSeed: null,
  persistSettings: true,
  settingsStorageFailed: false,
  activeProfile: null,
  equilibriumSolve: null,
  nistCatalog: null,
  activePotentialId: null,
  showStats: false,
  showThermo: true,
  hoveredAtom: null as number | null,
  selectedAtoms: [] as number[],
  measurementTool: null as MeasurementTool,
  measurementTarget: null as number | null,
  measurement: null as MolecularMeasurement | null,
  measurementLinkError: false,
  annotations: [] as Annotation[],
  labelStyle: 'tag' as LabelStyle,
  knowledgeLabels: [] as KnowledgeLabel[],
  knowledgeLabelThreshold: 1,
  knowledgeLabelMaxCount: 120,
  knowledgeLabelCullDistance: 150,
  knowledgeLabelKinds: new Set(['sphere', 'node']),
  showKnowledgeLabels: true,
  showLabelPerfHud: false,
  knowledgeLabelSearchQuery: '',
  knowledgeLabelSearchFilter: 'all' as const,
  pinnedKnowledgeLabelIds: new Set<string>(),
  highlightedNeighbors: new Set<number>(),
  showNeighbors: false,
  herdrTaskNodeIds: new Set<string>(),
  herdrEnabled: true,
  hiddenAtomTypes: new Set<number>(),
  atomTypeScales: {} as Record<number, number>,
  anomalyTracking: false,
  viewportMode: 'standard' as const,
  exportRequest: { type: null } as ExportRequest,
  flythrough: null as FlythroughSequence | null,
  flythroughPreview: false,
  flythroughTime: 0,
  // ─── Streaming (Two-Phase Loading) ───
  streamingProgress: 0,
  isStreamingFrames: false,
  fullTrajectoryReady: true,
  loadedAtomCount: 0,
};

/**
 * Keep dense molecular-dynamics vector fields legible on first use. The
 * sample is deterministic in VectorGlyphs, so reducing density removes visual
 * occlusion without introducing frame-to-frame flicker or changing the
 * magnitude reference computed from the full field.
 */
export function getDefaultVectorDensity(atomCount: number): number {
  if (!Number.isFinite(atomCount) || atomCount <= 0) return 1;
  const targetGlyphs = 300;
  return Math.max(0.01, Math.min(1, Math.round((targetGlyphs / atomCount) * 100) / 100));
}

/**
 * The URL/persistence state-delta contract. `buildStateDelta` emits only the
 * whitelisted fields whose values differ from DEFAULTS (short keys keep share
 * URLs compact); `applyStateDelta` sanitizes an untrusted delta back into a
 * partial state, filling every covered key with its default when missing or
 * invalid. The two cover EXACTLY the same key set — settings persistence and
 * `resetSettings` derive their whitelist from this pairing so it cannot drift.
 */
export function buildStateDelta(s: AppState): Record<string, unknown> {
  // ── Delta encoding: only include values that differ from defaults ──
  const delta: Record<string, unknown> = {};

  // Helper: truncate floats to 2 decimal places
  const r = (n: number) => Math.round(n * 100) / 100;
  const rArr = (a: number[]) => a.map(r);

  // Helper: arrays are "equal" if same length and all elements within epsilon
  const arrEq = (a: number[], b: number[]) =>
    a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.01);

  if (s.frame !== 0)                              delta.f = s.frame;
  if (s.colorScheme !== DEFAULTS.colorScheme)      delta.cs = s.colorScheme;
  if (s.atomColorSource !== COLOR_SCHEMES[s.colorScheme].atomColorSource) delta.acs = s.atomColorSource;
  if (s.colorMode !== 'type')                     delta.cm = s.colorMode;
  if (s.colorProperty !== null)                    delta.cp = s.colorProperty;
  if (s.colormap !== 'viridis')                    delta.cmap = s.colormap;
  if (s.vectorField !== null)                      delta.vf = s.vectorField;
  if (r(s.vectorScale) !== DEFAULTS.vectorScale)   delta.vsc = r(s.vectorScale);
  if (r(s.vectorDensity) !== DEFAULTS.vectorDensity) delta.vd = r(s.vectorDensity);
  if (s.uniformAtomColor !== '#1edce0')            delta.uac = s.uniformAtomColor;
  if (Object.keys(s.elementColorOverrides).length > 0) delta.eco = s.elementColorOverrides;
  if (s.postprocessPreset !== DEFAULTS.postprocessPreset) delta.pp = s.postprocessPreset;
  if (r(s.postprocessIntensity) !== DEFAULTS.postprocessIntensity) delta.pi = r(s.postprocessIntensity);
  if (s.effectOverrides) delta.pfx = s.effectOverrides;
  if (s.inkStyle !== 'off')                        delta.ink = INK_STYLE_LETTERS[s.inkStyle];
  if (r(s.inkWeight) !== DEFAULTS.inkWeight)       delta.iw = r(s.inkWeight);
  if (r(s.propertyEmissionStrength) !== DEFAULTS.propertyEmissionStrength) delta.pe = r(s.propertyEmissionStrength);
  if (!s.ssao)                                     delta.ssao = 0;
  if (!s.bloom)                                    delta.bloom = 0;
  if (s.dof)                                       delta.dof = 1;
  if (!s.showCell)                                 delta.cell = 0;
  if (!s.showAxes)                                 delta.axes = 0;
  if (r(s.atomScale) !== 1.0)                      delta.as = r(s.atomScale);
  if (s.backgroundPreset !== DEFAULTS.backgroundPreset) delta.bg = s.backgroundPreset;
  if (s.backgroundStyle !== DEFAULTS.backgroundStyle) delta.bgs = s.backgroundStyle;
  if (s.backgroundMotionPaused)                    delta.bmp = 1;
  if (r(s.backgroundMotionSpeed) !== DEFAULTS.backgroundMotionSpeed) delta.bms = r(s.backgroundMotionSpeed);
  if (r(s.backgroundOpacity) !== DEFAULTS.backgroundOpacity) delta.bo = r(s.backgroundOpacity);
  if (r(s.backgroundBrightness) !== DEFAULTS.backgroundBrightness) delta.bb = r(s.backgroundBrightness);
  if (r(s.backgroundSaturation) !== DEFAULTS.backgroundSaturation) delta.bs = r(s.backgroundSaturation);
  if (r(s.backgroundContrast) !== DEFAULTS.backgroundContrast) delta.bct = r(s.backgroundContrast);
  if (r(s.backgroundYawDegrees) !== DEFAULTS.backgroundYawDegrees) delta.by = r(s.backgroundYawDegrees);
  if (r(s.backgroundPitchDegrees) !== DEFAULTS.backgroundPitchDegrees) delta.bp = r(s.backgroundPitchDegrees);
  if (s.backgroundBackdropShape !== DEFAULTS.backgroundBackdropShape) delta.bds = s.backgroundBackdropShape;
  if (s.backgroundBackdropPattern !== DEFAULTS.backgroundBackdropPattern) delta.bdp = s.backgroundBackdropPattern;
  if (r(s.backgroundBackdropRadius) !== DEFAULTS.backgroundBackdropRadius) delta.bdr = r(s.backgroundBackdropRadius);
  if (s.filterShellShape !== 'off')                delta.fss = s.filterShellShape;
  if (s.filterShellPreset !== 'haze')              delta.fsp = s.filterShellPreset;
  if (r(s.filterShellOpacity) !== 0.24)            delta.fso = r(s.filterShellOpacity);
  if (r(s.filterShellRadius) !== 1.08)             delta.fsr = r(s.filterShellRadius);
  if (!arrEq(s.cameraPosition, [0, 0, 50]))       delta.cp3 = rArr(s.cameraPosition);
  if (!arrEq(s.cameraTarget, [0, 0, 0]))          delta.ct = rArr(s.cameraTarget);
  if (s.cameraFov !== 50)                          delta.fov = s.cameraFov;
  if (r(s.playbackSpeed) !== 1.0)                  delta.spd = r(s.playbackSpeed);
  if (r(s.ssaoIntensity) !== DEFAULTS.ssaoIntensity) delta.si = r(s.ssaoIntensity);
  if (r(s.bloomIntensity) !== DEFAULTS.bloomIntensity) delta.bi = r(s.bloomIntensity);
  if (s.dofFocus !== 50)                           delta.df = s.dofFocus;
  if (s.toneMapping !== 'aces')                    delta.tm = s.toneMapping;
  if (s.showBonds)                                 delta.bonds = 1;
  if (r(s.bondCutoff) !== 3.2)                     delta.bc = r(s.bondCutoff);
  if (r(s.bondTolerance) !== 0.45)                 delta.bt = r(s.bondTolerance);
  if (s.bondProfile !== 'auto')                    delta.brp = s.bondProfile === 'distance' ? 'd' : 'm';
  if (!s.showBondContacts)                         delta.bco = 0;
  if (s.materialScene !== DEFAULTS.materialScene)  delta.ms = s.materialScene;
  if (s.materialPreset !== DEFAULTS.materialPreset) delta.mp = s.materialPreset;
  if (r(s.materialIntensity) !== DEFAULTS.materialIntensity) delta.mi = r(s.materialIntensity);
  if (s.environmentPreset !== DEFAULTS.environmentPreset) delta.env = s.environmentPreset;
  if (r(s.ambientLightIntensity) !== DEFAULTS.ambientLightIntensity) delta.ali = r(s.ambientLightIntensity);
  if (r(s.dirLightIntensity) !== DEFAULTS.dirLightIntensity) delta.dli = r(s.dirLightIntensity);
  if (r(s.rimLightIntensity) !== DEFAULTS.rimLightIntensity) delta.rli = r(s.rimLightIntensity);
  if (s.atomTexture !== 'none')                    delta.at = s.atomTexture;
  if (r(s.surfaceRoughness) !== 0.0)               delta.sr = r(s.surfaceRoughness);
  if (r(s.surfacePolish) !== 0.0)                  delta.sp = r(s.surfacePolish);
  if (r(s.surfaceClearcoat) !== 0.0)               delta.scc = r(s.surfaceClearcoat);
  if (r(s.keyLightAzimuth) !== 40.0)               delta.kla = r(s.keyLightAzimuth);
  if (r(s.keyLightElevation) !== 45.0)             delta.kle = r(s.keyLightElevation);
  if (r(s.fillLightAzimuth) !== -120.0)            delta.fla = r(s.fillLightAzimuth);
  if (r(s.fillLightElevation) !== 10.0)            delta.fle = r(s.fillLightElevation);
  if (r(s.rimLightAzimuth) !== 160.0)              delta.rla = r(s.rimLightAzimuth);
  if (r(s.rimLightElevation) !== 30.0)             delta.rle = r(s.rimLightElevation);
  if (s.fillLightColor !== DEFAULTS.fillLightColor) delta.flc = s.fillLightColor;
  if (s.rimLightColor !== DEFAULTS.rimLightColor)  delta.rlc = s.rimLightColor;

  if (s.knowledgeLabelSearchQuery)               delta.ksq = s.knowledgeLabelSearchQuery;
  if (s.knowledgeLabelSearchFilter !== 'all')    delta.ksf = s.knowledgeLabelSearchFilter;
  if (s.pinnedKnowledgeLabelIds.size > 0)        delta.kpl = Array.from(s.pinnedKnowledgeLabelIds);

  return delta;
}

/** Sanitize an untrusted delta (URL `?s=` payload or stored settings record)
 *  into a partial state. Throws on a non-object delta so callers can warn. */
export function applyStateDelta(delta: unknown): Partial<AppState> {
  if (!delta || typeof delta !== 'object' || Array.isArray(delta)) {
    throw new Error('URL state must be an object.');
  }
  const s = delta as Record<string, unknown>;
  const colorScheme = resolveUrlColorScheme(s.cs, s);
  const scheme = COLOR_SCHEMES[colorScheme];
  // Merge delta onto defaults — missing keys stay at their default values
  return {
    frame: sanitizeIntegerRange(s.f, 0, 0, 10_000_000),
    colorScheme,
    atomColorSource: sanitizeAtomColorSource(s.acs, scheme.atomColorSource),
    colorMode: sanitizeColorMode(s.cm, scheme.atomColorMode),
    colorProperty: typeof s.cp === 'string' && s.cp.length <= 64 ? s.cp : null,
    colormap: sanitizeColormap(s.cmap),
    uniformAtomColor: sanitizeHexColor(typeof s.uac === 'string' ? s.uac : '#1edce0'),
    elementColorOverrides: sanitizeElementColorOverrides(s.eco),
    vectorField: typeof s.vf === 'string' && s.vf.length <= 64 ? s.vf : null,
    vectorScale: sanitizeNumberRange(s.vsc, DEFAULTS.vectorScale, 0.1, 10),
    vectorDensity: sanitizeNumberRange(s.vd, DEFAULTS.vectorDensity, 0.01, 1),
    postprocessPreset: sanitizePostprocessPreset(s.pp),
    postprocessIntensity: sanitizeNumberRange(s.pi, DEFAULTS.postprocessIntensity, 0, 2),
    effectOverrides: sanitizeEffectOverrides(s.pfx),
    inkStyle: sanitizeInkStyle(s.ink),
    inkWeight: sanitizeNumberRange(s.iw, DEFAULTS.inkWeight, 0.4, 2.5),
    propertyEmissionStrength: sanitizeNumberRange(s.pe, DEFAULTS.propertyEmissionStrength, 0, 1),
    ssao: sanitizeBinaryFlag(s.ssao, true),
    bloom: sanitizeBinaryFlag(s.bloom, true),
    dof: sanitizeBinaryFlag(s.dof, false),
    showCell: sanitizeBinaryFlag(s.cell, true),
    showAxes: sanitizeBinaryFlag(s.axes, true),
    atomScale: sanitizeNumberRange(s.as, 1.0, 0.05, 20),
    backgroundPreset: sanitizeString(s.bg, DEFAULTS.backgroundPreset, 64),
    backgroundStyle: sanitizeBackgroundStyle(s.bgs),
    backgroundMotionPaused: sanitizeBinaryFlag(s.bmp, false),
    backgroundMotionSpeed: sanitizeNumberRange(s.bms, DEFAULTS.backgroundMotionSpeed, 0.05, 2),
    backgroundOpacity: sanitizeNumberRange(s.bo, DEFAULTS.backgroundOpacity, 0.15, 1),
    backgroundBrightness: sanitizeNumberRange(s.bb, DEFAULTS.backgroundBrightness, 0.35, 1.8),
    backgroundSaturation: sanitizeNumberRange(s.bs, DEFAULTS.backgroundSaturation, 0, 2),
    backgroundContrast: sanitizeNumberRange(s.bct, DEFAULTS.backgroundContrast, 0.5, 1.8),
    backgroundYawDegrees: sanitizeNumberRange(s.by, DEFAULTS.backgroundYawDegrees, -180, 180),
    backgroundPitchDegrees: sanitizeNumberRange(s.bp, DEFAULTS.backgroundPitchDegrees, -45, 45),
    backgroundBackdropShape: sanitizeBackgroundBackdropShape(s.bds),
    backgroundBackdropPattern: sanitizeBackgroundBackdropPattern(s.bdp),
    backgroundBackdropRadius: sanitizeNumberRange(s.bdr, DEFAULTS.backgroundBackdropRadius, 0.25, 5),
    filterShellShape: sanitizeFilterShellShape(s.fss),
    filterShellPreset: sanitizeFilterShellPreset(s.fsp),
    filterShellOpacity: sanitizeNumberRange(s.fso, 0.24, 0, 0.65),
    filterShellRadius: sanitizeNumberRange(s.fsr, 1.08, 0.75, 4),
    cameraPosition: sanitizeVec3(s.cp3, [0, 0, 50]),
    cameraTarget: sanitizeVec3(s.ct, [0, 0, 0]),
    cameraFov: sanitizeNumberRange(s.fov, 50, 1, 179),
    playbackSpeed: sanitizeNumberRange(s.spd, 1.0, 0.0625, 16),
    ssaoIntensity: sanitizeNumberRange(s.si, DEFAULTS.ssaoIntensity, 0, 4),
    bloomIntensity: sanitizeNumberRange(s.bi, DEFAULTS.bloomIntensity, 0, 4),
    dofFocus: sanitizeNumberRange(s.df, 50, 0, 10_000),
    toneMapping: sanitizeToneMapping(s.tm),
    showBonds: sanitizeBinaryFlag(s.bonds, false),
    bondCutoff: sanitizeNumberRange(s.bc, 3.2, 0.01, 100),
    bondTolerance: sanitizeNumberRange(s.bt, 0.45, 0, 1.5),
    bondProfile: sanitizeBondProfile(s.brp),
    showBondContacts: sanitizeBinaryFlag(s.bco, true),
    materialScene: sanitizeMaterialScene(s.ms),
    materialPreset: sanitizeMaterialPreset(s.mp),
    materialIntensity: sanitizeNumberRange(s.mi, DEFAULTS.materialIntensity, 0, 1),
    environmentPreset: sanitizeEnvironmentPreset(s.env),
    ambientLightIntensity: sanitizeNumberRange(s.ali, DEFAULTS.ambientLightIntensity, 0, 4),
    dirLightIntensity: sanitizeNumberRange(s.dli, DEFAULTS.dirLightIntensity, 0, 4),
    rimLightIntensity: sanitizeNumberRange(s.rli, DEFAULTS.rimLightIntensity, 0, 4),
    atomTexture: sanitizeAtomTexture(s.at),
    surfaceRoughness: sanitizeNumberRange(s.sr, 0.0, -1, 1),
    surfacePolish: sanitizeNumberRange(s.sp, 0.0, -1, 1),
    surfaceClearcoat: sanitizeNumberRange(s.scc, 0.0, 0, 1),
    keyLightAzimuth: sanitizeNumberRange(s.kla, 40, -360, 360),
    keyLightElevation: sanitizeNumberRange(s.kle, 45, -90, 90),
    fillLightAzimuth: sanitizeNumberRange(s.fla, -120, -360, 360),
    fillLightElevation: sanitizeNumberRange(s.fle, 10, -90, 90),
    rimLightAzimuth: sanitizeNumberRange(s.rla, 160, -360, 360),
    rimLightElevation: sanitizeNumberRange(s.rle, 30, -90, 90),
    fillLightColor: sanitizeHexColor(typeof s.flc === 'string' ? s.flc : DEFAULTS.fillLightColor),
    rimLightColor: sanitizeHexColor(typeof s.rlc === 'string' ? s.rlc : DEFAULTS.rimLightColor),
    knowledgeLabelSearchQuery: sanitizeString(s.ksq, '', 256),
    knowledgeLabelSearchFilter: sanitizeKnowledgeFilter(s.ksf),
    pinnedKnowledgeLabelIds: new Set(sanitizeStringArray(s.kpl)),
  };
}

export const useStore = create<AppState>()(
  subscribeWithSelector((set, get) => ({
    ...DEFAULTS,

    setFile: (file, options) => {
      const firstFrame = file?.trajectory?.frames?.[0];
      const atomCount = firstFrame?.positions?.length ? firstFrame.positions.length / 3 : 0;
      // Reuse the domain for both the palette and the scale. Set's typed-array
      // iterator allocates a result per atom on some browsers.
      const seenTypes = new Set<number>();
      const types = firstFrame?.types;
      if (types) {
        for (let i = 0; i < types.length; i++) seenTypes.add(types[i]);
      }
      // Mapping is a function of raw type only. Preserve the core's
      // shape validation when a buffer is partial or has extra capacity.
      const hasElementIdentity = firstFrame ? hasCompleteElementMapping(
        firstFrame.natoms === firstFrame.types.length
          ? { types: Int32Array.from(seenTypes), natoms: seenTypes.size, typeSemantics: firstFrame.typeSemantics }
          : firstFrame,
      ) : false;
      const hasSourceBonds = Boolean(firstFrame?.bonds && firstFrame.bonds.length > 0);
      const canShowBondsByDefault = firstFrame
        ? hasSourceBonds || (hasElementIdentity && hasAngstromDistances(firstFrame))
        : false;

      // Drive a sensible first-frame look based on system content. The user
      // can change anything after, but they should never see "should I enable
      // bonds?" or "what's a good color scheme?" — we decide.
      const sceneDirective = pickSceneDirective(atomCount);
      const materialScene = getScene(sceneDirective.materialScene) ?? getScene(DEFAULT_SCENE_ID);

      // Pick a coloring scheme for the first read. Element identity is the
      // default; property coloring remains an explicit Molecule Color choice.
      const hasProperty = !!firstFrame?.properties && firstFrame.properties.size > 0;
      const schemeId = pickInitialScheme({ hasProperty, uniqueTypes: seenTypes.size, hasElementIdentity });
      const scheme = COLOR_SCHEMES[schemeId];

      // Heuristic for sparse knowledge-graph style datasets: if the bounding
      // box is huge relative to the average atomic radius, scale atoms up and
      // switch to a dark background so clusters read immediately.
      const bounds = file?.trajectory?.globalBounds;
      let sparseAtomScale: number | undefined;
      let sparseBackgroundPreset: string | undefined;
      if (bounds && atomCount > 0) {
        const dx = bounds.max[0] - bounds.min[0];
        const dy = bounds.max[1] - bounds.min[1];
        const dz = bounds.max[2] - bounds.min[2];
        const diagonal = Math.hypot(dx, dy, dz);
        let totalRadius = 0;
        let typeCount = 0;
        for (const t of seenTypes) {
          totalRadius += resolveTypeDisplayRadius(firstFrame!, t);
          typeCount += 1;
        }
        const avgRadius = typeCount > 0 ? totalRadius / typeCount : 0.5;
        // A large crystal can have a huge diagonal and still be densely
        // packed. Require room for >6 radii per site before inflating balls.
        // Count a thin sheet/line as one layer along its collapsed axes.
        const pitch = avgRadius * 6;
        const sites = Math.max(1, dx / pitch) * Math.max(1, dy / pitch) * Math.max(1, dz / pitch);
        if (diagonal / avgRadius > 150 && sites > atomCount) {
          sparseAtomScale = Math.min(5, Math.max(2, diagonal / 200));
          sparseBackgroundPreset = DEFAULTS.backgroundPreset;
        }
      }

      // The gallery can finish before ViewerApp loads. Apply preferences
      // beneath the new file's defaults in the same store update.
      const preferences = file ? firstFilePreferences() : undefined;
      const inkStyle = preferences?.inkStyle ?? get().inkStyle;
      set({
        ...preferences,
        file,
        // A freshly loaded file is no longer the saved view that was on screen.
        activeSavedView: null,
        ghostFile: null,
        frame: 0,
        playing: false,
        error: null,
        loading: false,
        loadProgress: 1,
        showBonds: options?.initialShowBonds ?? (sceneDirective.showBonds && canShowBondsByDefault),
        // A molecule that declares its chemistry has no cell: no padded box.
        showCell: sceneDirective.showCell && !(firstFrame?.chemistry && firstFrame.periodic === false),
        bondProfile: DEFAULTS.bondProfile,
        showBondContacts: DEFAULTS.showBondContacts,
        showAxes: sceneDirective.showAxes,
        postprocessPreset: sceneDirective.preset,
        postprocessIntensity: sceneDirective.intensity,
        effectOverrides: null,
        materialScene: materialScene?.id ?? DEFAULT_SCENE_ID,
        materialPreset: materialScene?.materialPreset ?? DEFAULTS.materialPreset,
        materialIntensity: materialScene?.materialIntensity ?? DEFAULTS.materialIntensity,
        environmentPreset: materialScene?.environmentPreset ?? DEFAULTS.environmentPreset,
        ambientLightIntensity: materialScene?.ambientIntensity ?? DEFAULTS.ambientLightIntensity,
        dirLightIntensity: materialScene?.dirLightIntensity ?? DEFAULTS.dirLightIntensity,
        rimLightIntensity: sceneDirective.rimLightIntensity,
        toneMapping: materialScene?.toneMapping ?? DEFAULTS.toneMapping,
        backgroundPreset: sparseBackgroundPreset ?? sceneDirective.backgroundPreset,
        atomScale: sparseAtomScale ?? DEFAULTS.atomScale,
        atomTexture: materialScene?.atomTexture ?? DEFAULTS.atomTexture,
        surfaceRoughness: sceneDirective.surfaceRoughness,
        surfacePolish: sceneDirective.surfacePolish,
        surfaceClearcoat: sceneDirective.surfaceClearcoat,
        fillLightColor: sceneDirective.fillLightColor,
        rimLightColor: sceneDirective.rimLightColor,
        // Coloring directive — visible default, easy to override in UI.
        colorScheme: schemeId,
        atomColorSource: scheme.atomColorSource,
        colorMode: scheme.atomColorMode,
        colorProperty: scheme.atomColorMode === 'property' ? get().colorProperty : null,
        // Vector glyphs reset per file — field ids are dataset-specific.
        vectorField: null,
        vectorScale: DEFAULTS.vectorScale,
        vectorDensity: getDefaultVectorDensity(atomCount),
        // Legacy mirrors of preset (PresetLegacyBridge re-syncs but writing
        // them here avoids a one-frame flash before the bridge catches up).
        // SSAO follows the same threshold as bond detection / preset
        // selection — anything past 'studio' is large enough that the
        // SSAO depth pass becomes a frame-rate liability. Bloom and DOF
        // are already gated to the most-cinematic presets which never
        // ship for big systems.
        ssao: sceneDirective.preset === 'studio',
        bloom: sceneDirective.preset === 'studio' || sceneDirective.preset === 'editorial' || sceneDirective.preset === 'cinematic',
        dof: sceneDirective.preset === 'cinematic',
        autoDepthOfField: sceneDirective.preset === 'cinematic',
        hoveredAtom: null,
        selectedAtoms: [],
        measurementTool: null,
        measurementTarget: null,
        measurement: null,
        measurementLinkError: false,
        rendererWarning: null,
        ...(options?.preserveStreamingTelemetry ? {} : { streamingTelemetry: null }),
        gpuBondsStatus: 'idle',
        bondSource: 'none',
        lastBondCount: 0,
        lastBondDetail: null,
        // Default-fill loadedAtomCount to atomCount so non-streaming
        // consumers don't need to special-case this field. The streaming
        // path overrides via setLoadedAtomCount during the load.
        loadedAtomCount: atomCount,
        // Saved URL state is applied after this and remains authoritative.
        // An Illustrate look carries over to the next molecule (the Play
        // tray's Ink is a way of seeing, not a per-file setting).
        ...(atomCount > 0 && atomCount < 25_000 ? sceneLookPatch(lookForInkStyle(inkStyle), atomCount) : {}),
      });
      // Fit the camera to the newly-loaded bounds immediately. URL-state
      // restore (decodeFromURL) may override this in a subsequent tick, but
      // the default fit must happen first so bare file loads frame the scene.
      const state = get();
      // Look across several lattice planes on the first open. An axial
      // view of a deep periodic crystal aligns columns and hides its shape.
      const freshCrystal = atomCount >= 400_000 && file?.trajectory.totalFrames === 1
        && (firstFrame?.periodic || firstFrame?.typeSemantics?.provenance === 'procedural-symbol')
        && state.cameraPreset === 'free' && state.cameraPosition === DEFAULTS.cameraPosition
        && state.cameraTarget === DEFAULTS.cameraTarget;
      const fit = fitCameraForState(state, freshCrystal ? [0.51, 0.3, 1] : undefined, seenTypes);
      if (fit) set({ cameraPosition: fit.position, cameraTarget: fit.target });
    },

    setGhostFile: (ghostFile) => set({ ghostFile }),
    attachFileSidecars: ({ thermo, profiles }) => set((s) => {
      if (!s.file) return {};
      return {
        file: {
          ...s.file,
          thermo: thermo !== undefined && thermo !== null ? thermo : s.file.thermo,
          profiles: profiles && profiles.length > 0
            ? [...(s.file.profiles ?? []), ...profiles]
            : s.file.profiles,
        },
      };
    }),
    setLoading: (loading, progress) => set((s) => ({
      loading,
      loadProgress: progress ?? s.loadProgress,
      // A new top-level load owns a fresh telemetry receipt. Do this before
      // GLIMBIN header/index callbacks fire, not in setFile after they fire.
      ...(loading && progress === 0 ? { streamingTelemetry: null } : {}),
    })),
    setActiveCardId: (id) => set({ activeCardId: id }),

    setError: (error) => set({ error, loading: false }),
    setRendererWarning: (rendererWarning) => set({ rendererWarning }),
    setStreamingTelemetry: (stats) => set({ streamingTelemetry: stats }),
    setViewportMode: (viewportMode) => set({ viewportMode }),

    setFrame: (frame) => {
      const f = get().file;
      if (!f) return;
      const maxFrame = f.trajectory.totalFrames - 1;
      set({ frame: Math.max(0, Math.min(frame, maxFrame)) });
    },

    nextFrame: () => {
      const { file, frame, loopMode } = get();
      if (!file) return;
      const max = file.trajectory.totalFrames - 1;
      if (max <= 0) {
        set({ frame: 0, ...(loopMode === 'once' ? { playing: false } : {}) });
        return;
      }
      if (frame >= max) {
        if (loopMode === 'loop') set({ frame: 0 });
        else if (loopMode === 'bounce') set({ frame: max - 1 });
        else if (loopMode === 'once') set({ playing: false });
      } else {
        set({ frame: frame + 1 });
      }
    },

    prevFrame: () => {
      const { file, frame, loopMode } = get();
      if (!file) return;
      const max = file.trajectory.totalFrames - 1;
      if (max <= 0) {
        set({ frame: 0 });
        return;
      }
      if (frame <= 0) {
        if (loopMode === 'loop') set({ frame: max });
        else if (loopMode === 'bounce') set({ frame: 1 });
        else set({ frame: 0 });
      } else {
        set({ frame: frame - 1 });
      }
    },

    togglePlay: () => set(s => ({ playing: !s.playing })),
    setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),
    setLoopMode: (loopMode) => set({ loopMode }),
    setScienceDiscretePlayback: (scienceDiscretePlayback: boolean) => set({ scienceDiscretePlayback }),

    setColorScheme: (colorScheme) => {
      const scheme = COLOR_SCHEMES[colorScheme];
      set({
        colorScheme,
        atomColorSource: scheme.atomColorSource,
        colorMode: scheme.atomColorMode,
      });
    },
    setAtomColorSource: (atomColorSource) => set({ atomColorSource }),
    setColorMode: (colorMode) => set({ colorMode }),
    setColorProperty: (colorProperty) => set({ colorProperty }),
    setColormap: (colormap) => set({ colormap, activeProfile: null }),
    setVectorField: (vectorField) => set({ vectorField }),
    setVectorScale: (vectorScale) =>
      set({ vectorScale: Math.max(0.1, Math.min(10, vectorScale)) }),
    setVectorDensity: (vectorDensity) =>
      set({ vectorDensity: Math.max(0.01, Math.min(1, vectorDensity)) }),
    setUniformAtomColor: (uniformAtomColor) => set({ uniformAtomColor: sanitizeHexColor(uniformAtomColor) }),
    setElementColorOverride: (atomicNumber, color) => set((state) => {
      const key = Math.round(atomicNumber);
      if (!Number.isInteger(key) || key < 1 || key > 255) return {};
      return {
        elementColorOverrides: {
          ...state.elementColorOverrides,
          [key]: sanitizeHexColor(color, state.elementColorOverrides[key] ?? '#1edce0'),
        },
      };
    }),
    resetElementColorOverride: (atomicNumber) => set((state) => {
      const key = Math.round(atomicNumber);
      const { [key]: _removed, ...elementColorOverrides } = state.elementColorOverrides;
      return { elementColorOverrides };
    }),
    resetElementColorOverrides: () => set({ elementColorOverrides: {} }),
    setAnomalyTracking: (anomalyTracking) => set({ anomalyTracking }),

    setPostprocessPreset: (postprocessPreset) => set({ postprocessPreset, effectOverrides: null }),
    setPostprocessIntensity: (postprocessIntensity) =>
      set({ postprocessIntensity: Math.max(0, Math.min(2, postprocessIntensity)) }),
    setInkStyle: (inkStyle) => set({ inkStyle: sanitizeInkStyle(inkStyle) }),
    setPropertyEmissionStrength: (propertyEmissionStrength) =>
      set({ propertyEmissionStrength: Math.max(0, Math.min(1, propertyEmissionStrength)) }),
    // Legacy individual toggles — no longer drive the EffectComposer (the
    // active preset does). Still mutate the legacy flags so MobileHUD's
    // toggles and AnomalyTracker's DOF check stay coherent until those are
    // migrated to read from the preset.
    toggleSSAO: () => set(s => ({ ssao: !s.ssao })),
    toggleBloom: () => set(s => ({ bloom: !s.bloom })),
    toggleDOF: () => set(s => ({ dof: !s.dof })),
    toggleAutoDOF: () => set(s => ({ autoDepthOfField: !s.autoDepthOfField })),
    setSSAOIntensity: (ssaoIntensity) => set({ ssaoIntensity }),
    setBloomIntensity: (bloomIntensity) => set({ bloomIntensity }),
    setDOFFocus: (dofFocus) => set({ dofFocus }),
    setToneMapping: (toneMapping) => set({ toneMapping }),

    toggleCell: () => set(s => ({ showCell: !s.showCell })),
    toggleAxes: () => set(s => ({ showAxes: !s.showAxes })),
    toggleBonds: () => set((s) =>
      s.showBonds
        ? { showBonds: false, bondSource: 'none', lastBondCount: 0, lastBondDetail: null }
        : { showBonds: true },
    ),
    setBondCutoff: (bondCutoff) => set({ bondCutoff }),
    setBondTolerance: (bondTolerance) => set({ bondTolerance }),
    setBondColorMode: (bondColorMode) => set({ bondColorMode }),
    setBondStats: (bondStats) => set({ bondStats }),
    setBondThresholdMode: (bondThresholdMode) => set({ bondThresholdMode }),
    setBondPercentileRange: (bondPercentileRange) => set({ bondPercentileRange }),
    applyPercentileCutoff: () => {
      const { bondStats, bondPercentileRange } = get();
      const cutoff = bondStats?.percentiles[`p${bondPercentileRange[1]}`];
      if (cutoff != null) set({ bondCutoff: cutoff, bondThresholdMode: 'percentile' });
    },
    toggleGrDrivenCutoff: () => set(s => ({ grDrivenCutoff: !s.grDrivenCutoff })),
    toggleFilamentMode: () => set(s => ({ filamentMode: !s.filamentMode })),
    toggleMeamScreening: () => set(s => ({ meamScreening: !s.meamScreening })),
    setUseGpuBonds: (useGpuBonds) => set({ useGpuBonds }),
    setGpuBondsStatus: (gpuBondsStatus) => set({ gpuBondsStatus }),
    reportBondsUpdate: (bondSource, lastBondCount, detail) => set({ bondSource, lastBondCount, lastBondDetail: detail ?? null }),
    setBondProfile: (bondProfile) => set({ bondProfile }),
    setShowBondContacts: (showBondContacts) => set({ showBondContacts }),
    
    // Bond Registry Actions
    registerBondDataset: (dataset: BondDataset) => set((s) => ({
      bondRegistry: { ...s.bondRegistry, [dataset.id]: dataset },
      activeBondDataset: s.activeBondDataset === null ? dataset.id : s.activeBondDataset
    })),
    setActiveBondDataset: (id: string | null) => set({ activeBondDataset: id }),
    setAtomScale: (atomScale) => set({ atomScale }),
    setBackgroundPreset: (backgroundPreset) => set({ backgroundPreset }),
    setBackgroundStyle: (backgroundStyle) => set({ backgroundStyle }),
    setBackgroundMotionPaused: (backgroundMotionPaused) => set({ backgroundMotionPaused }),
    setBackgroundMotionSpeed: (backgroundMotionSpeed) =>
      set({ backgroundMotionSpeed: sanitizeNumberRange(backgroundMotionSpeed, DEFAULTS.backgroundMotionSpeed, 0.05, 2) }),
    setBackgroundOpacity: (backgroundOpacity) =>
      set({ backgroundOpacity: sanitizeNumberRange(backgroundOpacity, DEFAULTS.backgroundOpacity, 0.15, 1) }),
    setBackgroundBrightness: (backgroundBrightness) =>
      set({ backgroundBrightness: sanitizeNumberRange(backgroundBrightness, DEFAULTS.backgroundBrightness, 0.35, 1.8) }),
    setBackgroundSaturation: (backgroundSaturation) =>
      set({ backgroundSaturation: sanitizeNumberRange(backgroundSaturation, DEFAULTS.backgroundSaturation, 0, 2) }),
    setBackgroundContrast: (backgroundContrast) =>
      set({ backgroundContrast: sanitizeNumberRange(backgroundContrast, DEFAULTS.backgroundContrast, 0.5, 1.8) }),
    setBackgroundYawDegrees: (backgroundYawDegrees) =>
      set({ backgroundYawDegrees: sanitizeNumberRange(backgroundYawDegrees, DEFAULTS.backgroundYawDegrees, -180, 180) }),
    setBackgroundPitchDegrees: (backgroundPitchDegrees) =>
      set({ backgroundPitchDegrees: sanitizeNumberRange(backgroundPitchDegrees, DEFAULTS.backgroundPitchDegrees, -45, 45) }),
    setBackgroundBackdropShape: (backgroundBackdropShape) => set({ backgroundBackdropShape }),
    setBackgroundBackdropPattern: (backgroundBackdropPattern) => set({ backgroundBackdropPattern }),
    setBackgroundBackdropRadius: (backgroundBackdropRadius) =>
      set({ backgroundBackdropRadius: sanitizeNumberRange(backgroundBackdropRadius, DEFAULTS.backgroundBackdropRadius, 0.25, 5) }),
    resetBackgroundAdjustments: () => set({
      backgroundMotionPaused: DEFAULTS.backgroundMotionPaused,
      backgroundMotionSpeed: DEFAULTS.backgroundMotionSpeed,
      backgroundOpacity: DEFAULTS.backgroundOpacity,
      backgroundBrightness: DEFAULTS.backgroundBrightness,
      backgroundSaturation: DEFAULTS.backgroundSaturation,
      backgroundContrast: DEFAULTS.backgroundContrast,
      backgroundYawDegrees: DEFAULTS.backgroundYawDegrees,
      backgroundPitchDegrees: DEFAULTS.backgroundPitchDegrees,
      backgroundBackdropShape: DEFAULTS.backgroundBackdropShape,
      backgroundBackdropPattern: DEFAULTS.backgroundBackdropPattern,
      backgroundBackdropRadius: DEFAULTS.backgroundBackdropRadius,
    }),
    setFilterShellShape: (filterShellShape) => set({ filterShellShape }),
    setFilterShellPreset: (filterShellPreset) => set({ filterShellPreset }),
    setFilterShellOpacity: (filterShellOpacity) => set({ filterShellOpacity: Math.max(0, Math.min(0.65, filterShellOpacity)) }),
    setFilterShellRadius: (filterShellRadius) => set({ filterShellRadius: Math.max(0.75, Math.min(4, filterShellRadius)) }),
    // Sanitized so untyped callers (dev probes, saved views, legacy bridges)
    // asking for the retired 'apartment' preset land on its replacement.
    setEnvironmentPreset: (environmentPreset) => set({ environmentPreset: sanitizeEnvironmentPreset(environmentPreset) }),
    setMaterialPreset: (materialPreset) => set({ materialPreset }),
    setMaterialScene: (materialScene) => set({ materialScene }),
    setMaterialIntensity: (materialIntensity) => set({ materialIntensity: Math.max(0, Math.min(1, materialIntensity)) }),

    applyMaterialScene: (sceneId: string) => {
      const scene = getScene(sceneId);
      if (!scene) return;
      set({
        materialScene: sceneId,
        materialPreset: scene.materialPreset,
        materialIntensity: scene.materialIntensity,
        environmentPreset: scene.environmentPreset,
        ambientLightIntensity: scene.ambientIntensity,
        dirLightIntensity: scene.dirLightIntensity,
        rimLightIntensity: scene.rimLightIntensity,
        postprocessPreset: scene.postprocessPreset,
        effectOverrides: null,
        toneMapping: scene.toneMapping,
        backgroundPreset: scene.backgroundPreset,
        atomTexture: scene.atomTexture,
        activeProfile: null, // Clear legacy profile
      });
    },

    setAmbientLightIntensity: (ambientLightIntensity) => set({ ambientLightIntensity }),
    setDirLightIntensity: (dirLightIntensity) => set({ dirLightIntensity }),
    setRimLightIntensity: (rimLightIntensity) => set({ rimLightIntensity: Math.max(0, Math.min(2, rimLightIntensity)) }),
    setAtomTexture: (atomTexture) => set({ atomTexture }),
    setSurfaceRoughness: (surfaceRoughness) => set({ surfaceRoughness: Math.max(-1, Math.min(1, surfaceRoughness)) }),
    setSurfacePolish: (surfacePolish) => set({ surfacePolish: Math.max(-1, Math.min(1, surfacePolish)) }),
    setSurfaceClearcoat: (surfaceClearcoat) => set({ surfaceClearcoat: Math.max(0, Math.min(1, surfaceClearcoat)) }),
    setKeyLightAzimuth: (keyLightAzimuth) => set({ keyLightAzimuth }),
    setKeyLightElevation: (keyLightElevation) => set({ keyLightElevation }),
    setFillLightAzimuth: (fillLightAzimuth) => set({ fillLightAzimuth }),
    setFillLightElevation: (fillLightElevation) => set({ fillLightElevation }),
    setRimLightAzimuth: (rimLightAzimuth) => set({ rimLightAzimuth }),
    setRimLightElevation: (rimLightElevation) => set({ rimLightElevation }),
    setFillLightColor: (fillLightColor) => set({ fillLightColor }),
    setRimLightColor: (rimLightColor) => set({ rimLightColor }),
    setActivePanel: (activePanel) => set(s => ({
      activePanel: s.activePanel === activePanel ? null : activePanel,
    })),
    setAuthPromptOpen: (authPromptOpen) => set({ authPromptOpen }),
    setActiveSavedView: (activeSavedView) => set({ activeSavedView }),
    setSavedViewsLibraryOpen: (savedViewsLibraryOpen) => set({ savedViewsLibraryOpen }),
    openConfigurator: (seed) => set({ configuratorOpen: true, configuratorSeed: seed ?? null }),
    closeConfigurator: () => set({ configuratorOpen: false }),
    openRunConfigurator: (seed) => set({ runConfiguratorOpen: true, runConfiguratorSeed: seed ?? null }),
    closeRunConfigurator: () => set({ runConfiguratorOpen: false }),
    setPersistSettings: (on) => {
      set({ persistSettings: on, settingsStorageFailed: false });
      lastPersistedPayload = null;
      try {
        const storage = window.localStorage;
        if (on) {
          storage.removeItem(SETTINGS_OFF_KEY);
          persistSettingsNow();
        } else {
          // Delete the snapshot even if the browser refuses the small marker.
          // Freeing that space first can also help when the quota is full.
          try {
            storage.removeItem(SETTINGS_STORAGE_KEY);
          } finally {
            if (storage.getItem(SETTINGS_OFF_KEY) !== '1') storage.setItem(SETTINGS_OFF_KEY, '1');
          }
        }
      } catch {
        set({ settingsStorageFailed: true });
      }
    },
    resetSettings: () => {
      // applyStateDelta({}) yields DEFAULTS for exactly the key set
      // buildStateDelta covers — the reset whitelist cannot drift from the
      // URL/persistence delta contract.
      set(applyStateDelta({}));
      clearSettingsStorage();
    },
    setEquilibriumSolve: (equilibriumSolve) => set({ equilibriumSolve }),
    setNistCatalog: (nistCatalog) => set({ nistCatalog }),
    setActivePotentialId: (activePotentialId) => set({ activePotentialId }),

    clearFile: () => set({
      file: null,
      ghostFile: null,
      frame: 0,
      playing: false,
      loading: false,
      loadProgress: 0,
      activeCardId: null,
      error: null,
      activePanel: null,
      studioDeck: null,
      viewMenuOpen: false,
      studyLensOpen: false,
      hoveredAtom: null,
      selectedAtoms: [],
      measurementTool: null,
      measurementTarget: null,
      measurement: null,
      measurementLinkError: false,
      exportRequest: { type: null },
      loadedAtomCount: 0,
      streamingProgress: 0,
      isStreamingFrames: false,
      fullTrajectoryReady: true,
      streamingTelemetry: null,
      rendererWarning: null,
      gpuBondsStatus: 'idle',
      bondSource: 'none',
      lastBondCount: 0,
      lastBondDetail: null,
    }),

    triggerExport: (req) => set(() => ({ exportRequest: { ...req, type: req.type ?? null } as ExportRequest })),
    clearExportRequest: () => set({ exportRequest: { type: null } }),

    // ─── Flythrough Actions ───
    setFlythrough: (flythrough) => set({ flythrough }),
    setFlythroughPreview: (flythroughPreview) => set({ flythroughPreview }),
    setFlythroughTime: (flythroughTime) => set({ flythroughTime }),

    addFlythroughKeyframe: (kf) => set((s) => {
      if (!s.flythrough) {
        return { flythrough: { keyframes: [kf], loop: false } };
      }
      if (s.flythrough.keyframes.length >= 5) return {}; // Max 5
      return {
        flythrough: {
          ...s.flythrough,
          keyframes: [...s.flythrough.keyframes, kf],
        },
      };
    }),

    removeFlythroughKeyframe: (index) => set((s) => {
      if (!s.flythrough) return {};
      const next = s.flythrough.keyframes.filter((_, i) => i !== index);
      if (next.length < 2) return { flythrough: null }; // Need at least 2
      return { flythrough: { ...s.flythrough, keyframes: next } };
    }),

    updateFlythroughKeyframe: (index, patch) => set((s) => {
      if (!s.flythrough) return {};
      const keyframes = s.flythrough.keyframes.map((kf, i) =>
        i === index ? { ...kf, ...patch } : kf
      );
      return { flythrough: { ...s.flythrough, keyframes } };
    }),

    setFlythroughLoop: (loop) => set((s) => {
      if (!s.flythrough) return {};
      return { flythrough: { ...s.flythrough, loop } };
    }),

    reset: () => set(({ persistSettings, settingsStorageFailed }) => ({
      ...DEFAULTS, persistSettings, settingsStorageFailed,
    })),

    setHoveredAtom: (hoveredAtom) => set({ hoveredAtom }),
    setSelectedAtoms: (nextSelectedAtoms) => set((s) => ({
      selectedAtoms: typeof nextSelectedAtoms === 'function'
        ? nextSelectedAtoms(s.selectedAtoms)
        : nextSelectedAtoms,
    })),
    setMeasurementTool: (measurementTool) => set({ measurementTool, measurementTarget: null }),
    setMeasurement: (measurement) => set({ measurement }),

    addAnnotation: (atomIndex, text) => set((s) => ({
      annotations: [
        ...s.annotations,
        {
          id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          atomIndex,
          text,
          createdAt: Date.now(),
        },
      ],
    })),
    removeAnnotation: (id) => set((s) => ({
      annotations: s.annotations.filter(a => a.id !== id),
    })),
    clearAnnotations: () => set({ annotations: [] }),
    setLabelStyle: (labelStyle) => set({ labelStyle }),

    setKnowledgeLabels: (knowledgeLabels) => set((s) => {
      const kinds = new Set<string>(s.knowledgeLabelKinds);
      for (const label of knowledgeLabels) {
        kinds.add(label.kind);
      }
      return { knowledgeLabels, knowledgeLabelKinds: kinds };
    }),
    clearKnowledgeLabels: () => set({ knowledgeLabels: [], knowledgeLabelKinds: new Set(['sphere', 'node']) }),
    setShowKnowledgeLabels: (showKnowledgeLabels) => set({ showKnowledgeLabels }),
    setKnowledgeLabelThreshold: (knowledgeLabelThreshold) => set({ knowledgeLabelThreshold }),
    setKnowledgeLabelMaxCount: (knowledgeLabelMaxCount) => set({ knowledgeLabelMaxCount }),
    setKnowledgeLabelCullDistance: (knowledgeLabelCullDistance) => set({ knowledgeLabelCullDistance }),
    setShowLabelPerfHud: (showLabelPerfHud) => set({ showLabelPerfHud }),
    setHighlightedNeighbors: (highlightedNeighbors) => set({ highlightedNeighbors }),
    setShowNeighbors: (showNeighbors) => set({ showNeighbors }),
    setHerdrEnabled: (herdrEnabled) => set({ herdrEnabled }),
    addHerdrTaskNode: (nodeId) => set((s) => ({
      herdrTaskNodeIds: new Set([...s.herdrTaskNodeIds, nodeId]),
    })),
    removeHerdrTaskNode: (nodeId) => set((s) => {
      const next = new Set(s.herdrTaskNodeIds);
      next.delete(nodeId);
      return { herdrTaskNodeIds: next };
    }),
    toggleKnowledgeLabelKind: (kind) =>
      set((state) => {
        const next = new Set(state.knowledgeLabelKinds);
        if (next.has(kind)) next.delete(kind);
        else next.add(kind);
        return { knowledgeLabelKinds: next };
      }),

    toggleAtomType: (type) => set((s) => {
      const next = new Set(s.hiddenAtomTypes);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return { hiddenAtomTypes: next };
    }),

    showAllAtomTypes: () => set({ hiddenAtomTypes: new Set<number>() }),

    soloAtomType: (type) => set((s) => {
      // Get all types from current file
      const file = s.file;
      if (!file) return {};
      const frame = file.trajectory.frames[s.frame];
      if (!frame) return {};
      const allTypes = new Set<number>();
      for (let i = 0; i < frame.natoms; i++) allTypes.add(frame.types[i]);
      // Hide all except the given type
      const hidden = new Set<number>();
      allTypes.forEach(t => { if (t !== type) hidden.add(t); });
      return { hiddenAtomTypes: hidden };
    }),

    setAtomTypeScale: (type, scale) => set((s) => ({
      atomTypeScales: { ...s.atomTypeScales, [type]: scale },
    })),

    resetAtomTypeScales: () => set({ atomTypeScales: {} }),

    setCameraState: (position, target) => set({ cameraPosition: position, cameraTarget: target }),

    setCameraViewportAspect: (cameraViewportAspect) => {
      if (!Number.isFinite(cameraViewportAspect) || cameraViewportAspect <= 0) return;
      set({ cameraViewportAspect });
    },

    fitCameraView: () => {
      const state = get();
      const fit = fitCameraForState(state);
      if (!fit) return;
      set({
        cameraPosition: fit.position,
        cameraTarget: fit.target,
      });
    },

    setCameraPreset: (cameraPreset) => {
      const state = get();
      if (!state.file) return;
      if (cameraPreset === 'free') {
        set({ cameraPreset });
        return;
      }
      const fit = fitCameraForState(state, cameraPresetDirection(cameraPreset));
      if (!fit) return;
      set({ cameraPreset, cameraPosition: fit.position, cameraTarget: fit.target });
    },
    setShowScaleBar: (showScaleBar) => set({ showScaleBar }),

    setStudioDeck: (studioDeck) => set({ studioDeck }),
    setViewMenuOpen: (viewMenuOpen) => set({ viewMenuOpen }),
    setStudyLensOpen: (studyLensOpen) => set({ studyLensOpen }),
    toggleViewMenu: () => set(s => ({ viewMenuOpen: !s.viewMenuOpen })),
    toggleStudyLens: () => set(s => ({ studyLensOpen: !s.studyLensOpen })),
    setColorblindMode: (colorblindMode) => {
      // Auto-switch to a colorblind-friendly palette
      if (colorblindMode) {
        set({ colorblindMode, colormap: 'viridis' });
      } else {
        set({ colorblindMode });
      }
    },

    applyVisualProfile: (profileId) => set(() => {
      switch (profileId) {
        case 'publication':
          return {
            activeProfile: 'publication',
            backgroundPreset: 'white',
            toneMapping: 'aces', ssao: true, ssaoIntensity: 0.8,
            bloom: false, dof: false, materialPreset: 'matte', atomTexture: 'none',
            environmentPreset: 'studio', ambientLightIntensity: 0.8, dirLightIntensity: 1.0,
            colormap: 'coolwarm', colorMode: 'type'
          };
        case 'neon':
          return {
            activeProfile: 'neon',
            backgroundPreset: 'void',
            toneMapping: 'aces', ssao: false,
            bloom: true, bloomIntensity: 0.6, dof: false,
            materialPreset: 'metallic', atomTexture: 'none',
            environmentPreset: 'none', ambientLightIntensity: 0.1, dirLightIntensity: 0.2,
            colormap: 'neon', colorMode: 'type'
          };
        case 'cinematic':
          return {
            activeProfile: 'cinematic',
            backgroundPreset: 'deep',
            toneMapping: 'aces', ssao: true, ssaoIntensity: 0.7,
            bloom: true, bloomIntensity: 0.3, dof: true, dofFocus: 50, autoDepthOfField: true,
            materialPreset: 'metallic', atomTexture: 'scratched',
            environmentPreset: 'studio', ambientLightIntensity: 0.4, dirLightIntensity: 1.5,
            colormap: 'viridis', colorMode: 'type'
          };
        case 'raw':
          return {
            activeProfile: 'raw',
            backgroundPreset: 'dark',
            toneMapping: 'none', ssao: false,
            bloom: false, dof: false, materialPreset: 'default', atomTexture: 'none',
            environmentPreset: 'studio', ambientLightIntensity: 0.35, dirLightIntensity: 1.2,
            colormap: 'viridis', colorMode: 'type'
          };
        default:
          return {};
      }
    }),

    encodeToURL: () => {
      const json = JSON.stringify(buildStateDelta(get()));
      // URL-safe base64: replace +/= with -_. for shorter, URL-friendly tokens
      return btoa(json).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },

    decodeFromURL: (params) => {
      try {
        if (params.length > URL_STATE_MAX_ENCODED_LENGTH) {
          throw new Error('URL state exceeds the supported size.');
        }
        // Restore URL-safe base64 back to standard base64
        let b64 = params.replace(/-/g, '+').replace(/_/g, '/');
        // Re-pad if needed
        while (b64.length % 4) b64 += '=';

        set(applyStateDelta(JSON.parse(atob(b64))));
      } catch {
        console.warn('Failed to decode URL state');
      }
    },

    // ─── Streaming Actions ───
    appendFrames: (frames: Frame[]) => set(state => {
      if (!state.file) return state;
      const existing = state.file.trajectory.frames;
      const merged = [...existing, ...frames];
      return {
        file: {
          ...state.file,
          trajectory: {
            ...state.file.trajectory,
            frames: merged,
            totalFrames: merged.length,
          },
        },
      };
    }),
    setStreamingProgress: (p: number) => set(() => ({ streamingProgress: p })),
    setFullTrajectoryReady: (ready: boolean) => set(() => ({ fullTrajectoryReady: ready, isStreamingFrames: !ready })),
    setLoadedAtomCount: (count: number) => set(() => ({ loadedAtomCount: count })),
  }))
);

// ─── Settings persistence (localStorage) ───
//
// Storage shape under `lupi:settings:v1` (the version lives in the key):
//   { "persist": boolean, "delta": Record<string, unknown> }
// `delta` uses the exact short-key vocabulary of the shareable-URL `?s=`
// parameter (buildStateDelta / applyStateDelta), so on-device persistence and
// share links can never drift apart. Off deletes this record. A separate
// flag survives resets and old tabs writing the original key.
export const SETTINGS_STORAGE_KEY = 'lupi:settings:v1';
const SETTINGS_OFF_KEY = 'lupi:settings:off:v1';
const SETTINGS_PERSIST_DEBOUNCE_MS = 250;

let settingsPersistenceStop: (() => void) | null = null;
let lastPersistedPayload: string | null = null;
let preparedBeforeViewer = false;

function readSettingsStorage(): { persist: boolean; delta: Record<string, unknown> } | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    if (window.localStorage.getItem(SETTINGS_OFF_KEY) === '1') return { persist: false, delta: {} };
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as { persist?: unknown; delta?: unknown };
    return {
      persist: record.persist !== false,
      delta: record.delta && typeof record.delta === 'object' && !Array.isArray(record.delta)
        ? record.delta as Record<string, unknown>
        : {},
    };
  } catch {
    return null; // blocked storage or corrupt JSON — start from defaults
  }
}

/** Read only. The viewer owns migration, the listener and the write timer.
 * Even a missing snapshot is a decision: a later read must not replace edits. */
function firstFilePreferences(): Partial<AppState> | undefined {
  if (settingsPersistenceStop || preparedBeforeViewer || typeof window === 'undefined') return;
  preparedBeforeViewer = true;
  if (!useStore.getState().persistSettings) return;
  const stored = readSettingsStorage();
  if (!stored) return;
  return stored.persist ? applyStateDelta(stored.delta) : { persistSettings: false };
}

function persistSettingsNow(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const state = useStore.getState();
    if (!state.persistSettings) return;
    const payload = JSON.stringify({ persist: true, delta: buildStateDelta(state) });
    if (payload === lastPersistedPayload) return; // nothing whitelisted changed
    // Another tab may have opted out before its storage event reaches us.
    if (window.localStorage.getItem(SETTINGS_OFF_KEY) === '1') {
      state.setPersistSettings(false);
      return;
    }
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, payload);
    lastPersistedPayload = payload;
    if (state.settingsStorageFailed) useStore.setState({ settingsStorageFailed: false });
  } catch {
    if (!useStore.getState().settingsStorageFailed) useStore.setState({ settingsStorageFailed: true });
  }
}

function clearSettingsStorage(): void {
  lastPersistedPayload = null;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
  } catch {
    /* storage blocked */
  }
}

/** Apply the stored settings record to the store. Exported for tests and for
 *  the boot path; returns false when there is nothing valid to apply. A `?s=`
 *  URL decoded later naturally overrides these values. */
export function rehydrateSettingsFromStorage(): boolean {
  const stored = readSettingsStorage();
  if (!stored) return false;
  if (!stored.persist) {
    useStore.getState().setPersistSettings(false);
    return false;
  }
  // An opt-out above still applies if another tab changed it during loading.
  // Never replay a snapshot over a prepared file or a newer shared view.
  if (preparedBeforeViewer || !useStore.getState().persistSettings) return false;
  useStore.setState(applyStateDelta(stored.delta));
  return true;
}

/**
 * Wire cross-session settings persistence: rehydrate once, then mirror
 * whitelisted changes into localStorage (debounced). Idempotent — the second
 * call returns the existing teardown. SSR/test-safe: no-ops without
 * `window.localStorage`. Called once from the viewer bootstrap (ViewerApp).
 */
export function initSettingsPersistence(): () => void {
  if (settingsPersistenceStop) return settingsPersistenceStop;
  if (typeof window === 'undefined') return () => {};
  rehydrateSettingsFromStorage();
  preparedBeforeViewer = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = useStore.subscribe(state => {
    if (!state.persistSettings || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      persistSettingsNow();
    }, SETTINGS_PERSIST_DEBOUNCE_MS);
  });
  // Other tabs can stop this tab's writes. Never turn a stale writer back
  // on or replace its live scene because a different tab opted in.
  const onStorage = (event: StorageEvent) => {
    if (!event.newValue || (event.key !== SETTINGS_OFF_KEY && event.key !== SETTINGS_STORAGE_KEY)) return;
    try {
      if (event.storageArea === window.localStorage && window.localStorage.getItem(SETTINGS_OFF_KEY) === '1') {
        useStore.getState().setPersistSettings(false);
      }
    } catch {
      /* storage blocked */
    }
  };
  window.addEventListener('storage', onStorage);
  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    window.removeEventListener('storage', onStorage);
    unsubscribe();
    if (settingsPersistenceStop === stop) settingsPersistenceStop = null;
  };
  settingsPersistenceStop = stop;
  return stop;
}

/**
 * Pick the opening-frame visual directive for a freshly-loaded file. This
 * is the place to encode editorial defaults: small molecules open as a
 * polished showcase, medium systems keep the studio read with bonds, large
 * ones step down to paper, and very-large systems drop to diagram.
 * bonds off — performance over polish). The user can override in the panels.
 */
function pickSceneDirective(atomCount: number): {
  showBonds: boolean;
  showCell: boolean;
  showAxes: boolean;
  preset: AppState['postprocessPreset'];
  intensity: number;
  materialScene: string;
  backgroundPreset: string;
  surfaceRoughness: number;
  surfacePolish: number;
  surfaceClearcoat: number;
  rimLightIntensity: number;
  fillLightColor: string;
  rimLightColor: string;
} {
  if (atomCount === 0) {
    return {
      showBonds: false,
      showCell: false,
      showAxes: false,
      preset: 'studio',
      intensity: 1.0,
      materialScene: DEFAULT_SCENE_ID,
      backgroundPreset: DEFAULTS.backgroundPreset,
      surfaceRoughness: 0,
      surfacePolish: 0,
      surfaceClearcoat: 0,
      rimLightIntensity: 0.3,
      fillLightColor: '#8888ff',
      rimLightColor: '#ffffff',
    };
  }
  if (atomCount < 300) {
    return {
      showBonds: true,
      showCell: false,
      showAxes: false,
      preset: 'editorial',
      intensity: 0.92,
      materialScene: DEFAULT_SCENE_ID,
      backgroundPreset: DEFAULTS.backgroundPreset,
      surfaceRoughness: -0.08,
      surfacePolish: 0.22,
      surfaceClearcoat: 0.18,
      rimLightIntensity: 0.48,
      fillLightColor: '#90b4ff',
      rimLightColor: '#7de9ff',
    };
  }
  if (atomCount < 25_000) {
    return {
      showBonds: true,
      showCell: true,
      showAxes: false,
      preset: 'studio',
      intensity: 1.0,
      materialScene: DEFAULT_SCENE_ID,
      backgroundPreset: DEFAULTS.backgroundPreset,
      surfaceRoughness: -0.04,
      surfacePolish: 0.14,
      surfaceClearcoat: 0.12,
      rimLightIntensity: 0.36,
      fillLightColor: '#8888ff',
      rimLightColor: '#c7f9ff',
    };
  }
  if (atomCount < 200_000) {
    // 30k-class gallery pieces can infer 60k-180k bonds. Start atoms-first
    // and let the user opt into bonds once oriented.
    return {
      showBonds: false,
      showCell: true,
      showAxes: false,
      preset: 'paper',
      intensity: 0.85,
      materialScene: 'laboratory',
      backgroundPreset: 'white',
      surfaceRoughness: 0,
      surfacePolish: 0,
      surfaceClearcoat: 0,
      rimLightIntensity: 0,
      fillLightColor: '#8888ff',
      rimLightColor: '#ffffff',
    };
  }
  // Very-large systems — performance over polish on the first frame. User
  // can flip back into 'studio' if their machine handles it.
  return {
    showBonds: false,
    showCell: true,
    showAxes: false,
    preset: 'diagram',
    intensity: 1.0,
    materialScene: 'blueprint',
    backgroundPreset: 'slate',
    surfaceRoughness: 0,
    surfacePolish: 0,
    surfaceClearcoat: 0,
    rimLightIntensity: 0,
    fillLightColor: '#8888ff',
    rimLightColor: '#ffffff',
  };
}

// Dev-only window probe. Lets Needle Tools / Three.js DevTools / a paste-and-
// poke browser console reach the store without prop-drilling. Gone in prod.
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as any).__atlas = (window as any).__atlas ?? {};
  (window as any).__atlas.store = useStore;
  (window as any).__atlas.getState = () => useStore.getState();
  (window as any).__lupi = (window as any).__atlas;
  // Helpful console one-liners — log on first access, not on every read.
  if (!(window as any).__atlas.__intro) {
    (window as any).__atlas.__intro = true;
    console.log(
      '%c[lupi dev]%c window.__lupi/window.__atlas available - store, getState(), three (after Canvas mount)',
      'color:#1edce0;font-weight:bold', 'color:#94a3b8',
    );
  }
}
