import { type ComponentProps, lazy, memo, Suspense, useCallback, useMemo, useState, useEffect } from 'react';
import { OrbitControls } from '@react-three/drei/webgpu';
import * as THREE from 'three';
import { useStore } from '../store';
import { useSmoothFramePlayback, type InterpolatedFrameState } from '../hooks/useSmoothFramePlayback';
import { AtomsOptimized, resolveLoadedAtomCount, useAtomPickingHash } from '@atlas/scene/AtomsOptimized';
import { getCameraRig } from '../camera/rigApi';
import { SoftwareAtoms, useSoftwareAtoms } from '@atlas/scene/SoftwareAtoms';
import {
  NavigationLayer,
  AtomsTransmission,
  MAX_TRANSMISSION_ATOMS,
  transmissionQuality,
  resolveAtomQualityTier,
  suggestOcclusionRadius,
  suggestContactRange,
  useAtomClusters,
  useAtomOcclusion,
  useContactOcclusion,
  CONTACT_OCCLUSION_MAX_ATOMS,
  DEFAULT_CONTACT_OCCLUSION_STRENGTH,
  type AtomQualityTier,
} from '@atlas/scene';
import { reportActiveTransmissionQuality } from '../mcp/transmissionRuntime';
import { MOLECULAR_RECIPE_ID } from '@atlas/core/bonds';
import { getPerceivedBonds, molecularBondStubReach, resolveFrameRecipe } from '../bonds/perceivedBonds';
import { AtomClusters } from '@atlas/scene/AtomClusters';
import { Bonds } from '@atlas/scene/Bonds';
import { emitIntent, validateSourceBondTopology, distanceBondCutoff } from '@atlas/scene';
import { SimulationCell } from '@atlas/scene/SimulationCell';
import { VectorGlyphs, type VectorGlyphStats } from '@atlas/scene';
import {
  detectFrameVectorFields,
  ensureVectorMagnitude,
  getElementSpec,
  resolveAtomicNumber,
  resolveTypeDisplayRadius,
} from '@atlas/core';
import { AnomalyTracker } from '@atlas/scene/AnomalyTracker';
import { GhostAtoms } from '../GhostAtoms';
import { AtomPicker } from '@atlas/scene/AtomPicker';
import { SelectionMarkers } from '../SelectionMarkers';
import { MeasurementLayer } from '../MeasurementLayer';
import {
  captureMeasurement,
  resolveMeasurementAtomIndices,
  requiredMeasurementAtoms,
} from '../measurements';
import { CameraFocus } from '../CameraFocus';
import { PlayLayer } from '../play/PlayLayer';
import { LiveField, type FieldLayer, type FieldOverlayStatus } from './LiveFields';
import { usePlayStore } from '../play/playStore';
import { DisplayFollowDriver } from '../play/displayFollow';
import { AtomGlowDriver } from '../play/AtomGlowDriver';
import { InkLookDriver, opensInInk } from '../ink/InkLookDriver';
import { CameraToys } from '../camera/CameraToys';
import { ReplayDirector } from '../replay/ReplayDirector';
import { FoilDriver } from '../remix/FoilDriver';
import { shownFinish, useRemixStore } from '../remix/remixStore';
import { RemixBackdropFade } from '../remix/RemixBackdropFade';
import { LupiCameraRig } from '../camera/LupiCameraRig';
import { ViewInsetDriver } from '../camera/ViewInsetDriver';
import { markCanvasSelection } from '../camera/selectionSource';
import { AtomTrails } from '../AtomTrails';
import { MoleculeFilterShell } from '../MoleculeFilterShell';
import { MoleculeShadow } from '../MoleculeShadow';
import { LupiContactShadow } from '../LupiContactShadow';
import {
  SPECIMEN_SHADOW,
  specimenShadowEnabled,
  specimenFloorShadowVisible,
  specimenShadowOpacity,
  specimenShadowPlacement,
  specimenShadowResolution,
  specimenShadowSkew,
  type SpecimenShadowPlacement,
} from '../specimenShadow';
import { AxesGizmo } from '../viewer/AxesGizmo';
import { SceneLighting } from '../SceneLighting';
import { ScenePostprocessing } from '../postprocess/ScenePostprocessing';
import { ExportManager } from '../ExportManager';
import { track, ANALYTICS_EVENTS } from '../analytics';
import { AppBackground, type BackgroundAssetAdjustments } from './AppBackground';

import type { BackgroundBackdropShape, BackgroundBackdropPattern } from '../store';
import type { Frame } from '@atlas/core/types';
import type { MutableRefObject } from 'react';
import type { SpatialHash3D } from '@atlas/scene/SpatialHash';
import type { PickBonds } from '@atlas/scene';
import type { BgMedia, BgPreset } from '../backgroundPresets';
import { MAX_INTERACTIVE_PICKING_ATOMS } from '../deviceCapabilities';
import { atomLevelOfDetail, LARGE_SCENE_ATOM_THRESHOLD } from './atomLevelOfDetail';

// Keep the scene interactive while an individual overlay loads for the first time.
const AnnotationsLayer = lazy(() => import('../AnnotationsLayer').then(m => ({ default: m.AnnotationsLayer })));
const KnowledgeLabelsLayer = lazy(() => import('../KnowledgeLabelsLayer').then(m => ({ default: m.KnowledgeLabelsLayer })));
const AtomInfoHUD = lazy(() => import('../AtomInfoHUD').then(m => ({ default: m.AtomInfoHUD })));

/**
 * `?controls=orbit` brings back drei's OrbitControls in place of the Lupi
 * camera rig (the wave-1 escape hatch). Read once, at module load.
 */
const ORBIT_FALLBACK = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('controls') === 'orbit';

const ATOM_OCCLUSION_STRENGTH = 0.55;

/**
 * Largest covalent radius among a frame's atom types, or undefined when any
 * type has no element mapping. The scan is O(atoms) but a trajectory's frames
 * usually share one type buffer, so the result is cached per buffer instead of
 * rescanning on every source-frame change during playback.
 */
const covalentRadiusCache = new WeakMap<Int32Array, { semanticsKey: string; value: number | undefined }>();
function maxCovalentRadiusForFrame(frame: Frame): number | undefined {
  const semanticsKey = JSON.stringify(frame.typeSemantics ?? null);
  const cached = covalentRadiusCache.get(frame.types);
  if (cached && cached.semanticsKey === semanticsKey) return cached.value;
  const seen = new Set<number>();
  let maxR = 0;
  let value: number | undefined = 0;
  for (let i = 0; i < frame.natoms; i++) {
    const t = frame.types[i];
    if (seen.has(t)) continue;
    seen.add(t);
    const atomicNumber = resolveAtomicNumber(frame, t);
    if (atomicNumber === undefined) {
      value = undefined;
      break;
    }
    const r = getElementSpec(atomicNumber).radius;
    if (r > maxR) maxR = r;
  }
  if (value !== undefined) value = maxR;
  covalentRadiusCache.set(frame.types, { semanticsKey, value });
  return value;
}

/** Smallest and largest display radius among a frame's atom types (cached per type buffer). */
const displayRadiusCache = new WeakMap<Int32Array, { semanticsKey: string; min: number; max: number }>();
function displayRadiusRangeForFrame(frame: Frame): { min: number; max: number } {
  const semanticsKey = JSON.stringify([frame.typeSemantics ?? null, frame.distanceSemantics ?? null]);
  const cached = displayRadiusCache.get(frame.types);
  if (cached && cached.semanticsKey === semanticsKey) return cached;
  const seen = new Set<number>();
  let minR = Infinity;
  let maxR = 0;
  for (let i = 0; i < frame.natoms; i++) {
    const t = frame.types[i];
    if (seen.has(t)) continue;
    seen.add(t);
    const r = resolveTypeDisplayRadius(frame, t);
    if (r > maxR) maxR = r;
    if (r > 0 && r < minR) minR = r;
  }
  const entry = { semanticsKey, min: Number.isFinite(minR) ? minR : 0, max: maxR };
  displayRadiusCache.set(frame.types, entry);
  return entry;
}

/** Bond radius the viewer draws (Bonds `radius`), also the contact bond-stub radius. */
const BOND_RADIUS = 0.12;

/** Contact occlusion on phones (quality tier 0) up to this many atoms. */
const CONTACT_OCCLUSION_MOBILE_MAX_ATOMS = 60_000;

interface SpecimenShadowProps {
  atomCount: number;
  frame: Frame;
  hiddenAtomTypes: ReadonlySet<number>;
  placement: SpecimenShadowPlacement;
  opacity: number;
  playing: boolean;
  keyLightAzimuth: number;
  keyLightElevation: number;
}

/**
 * The Specimen floor shadow: a CPU splat of the visible atoms (one blurred
 * canvas per recompute; see LupiContactShadow) whose penumbra widens with
 * height and leans away from the key light. The mask grows with the
 * structure and is disabled once the scene is dense enough
 * that the splat would stall the main thread. During playback `frames={0}`
 * keeps the last mask instead of re-splatting per frame.
 */
const SpecimenShadow = memo(function SpecimenShadow({
  atomCount,
  frame,
  hiddenAtomTypes,
  placement,
  opacity,
  playing,
  keyLightAzimuth,
  keyLightElevation,
}: SpecimenShadowProps) {
  const skew = useMemo(
    () => specimenShadowSkew(keyLightAzimuth, keyLightElevation),
    [keyLightAzimuth, keyLightElevation],
  );
  const capturing = useStore(s => s.exportRequest.type !== null);
  if (!specimenShadowEnabled(atomCount)) return null;

  return (
    <LupiContactShadow
      position={placement.center}
      scale={placement.planeSize}
      blur={SPECIMEN_SHADOW.blur}
      far={placement.far}
      opacity={opacity}
      resolution={specimenShadowResolution(atomCount, capturing)}
      frames={playing ? 0 : 1}
      color={SPECIMEN_SHADOW.color}
      frame={frame}
      hiddenAtomTypes={hiddenAtomTypes}
      spread={SPECIMEN_SHADOW.spread}
      skew={skew}
    />
  );
});

// Reporting a pick hash, bond count or field status can re-render this
// parent. Don't commit the same geometry and wake the renderer again.
const AtomImpostors = memo(AtomsOptimized);
const BondImpostors = memo(Bonds);
const reportBonds: NonNullable<ComponentProps<typeof Bonds>['onBondsUpdate']> = info =>
  useStore.getState().reportBondsUpdate(info.source, info.count, info.detail);
const reportGpuStatus: NonNullable<ComponentProps<typeof Bonds>['onGpuStatusChange']> = status =>
  useStore.getState().setGpuBondsStatus(status);

function atomIsVisible(frame: Frame | undefined, hidden: ReadonlySet<number>, index: number) {
  return frame != null && index >= 0 && index < frame.natoms && !hidden.has(frame.types[index]);
}

// Crossing an atom boundary only changes the ring and glow. Keep hover out
// of the scene's geometry, lighting, camera and measurement subscriptions.
function AtomFeedback({
  hiddenTypes, showHoverRing, ...markers
}: Omit<ComponentProps<typeof SelectionMarkers>, 'hoveredAtom' | 'showHoverRing'> & {
  hiddenTypes: ReadonlySet<number>;
  showHoverRing: boolean;
}) {
  const hoveredAtom = useStore(({ hoveredAtom: index }) =>
    index != null && atomIsVisible(markers.frame, hiddenTypes, index) ? index : null,
  );
  const showMarkers = markers.selectedAtoms.length > 0 || (hoveredAtom != null &&
    (showHoverRing || (markers.dimNonNeighbors && !!markers.highlightedNeighbors?.size)));
  return (
    <>
      {showMarkers && <SelectionMarkers {...markers} showHoverRing={showHoverRing} hoveredAtom={hoveredAtom} />}
      <AtomGlowDriver hoveredAtom={hoveredAtom} selectedAtoms={markers.selectedAtoms} enabled={!showHoverRing} />
    </>
  );
}

export function ViewerScene({
  file,
  currentFrame,
  interpolatedFrame,
  interpolatedNextFrame,
  interpolationFactor,
  interpolatedFrameKey,
  ghostFile,
  interpState,
  liveStateRef,
  deviceMaxAtoms,
  deviceQualityTier,
  loadedAtomCount,
  center,
  cameraDistance,
  cameraMinDistance,
  filterShellBaseRadius,
  bgTop,
  bgBottom,
  bgMedia,
  bgProcedural,
  bgAdjustments,
  bgStyle,
  backdropShape,
  backdropPattern,
  backdropRadius,
  interactedForFileRef,
  activeVectorField,
  setVectorStats,
  fieldLayer,
  onFieldStatus,
}: {
  fieldLayer?: FieldLayer | null;
  onFieldStatus?: (status: FieldOverlayStatus | null) => void;
  file: ReturnType<typeof useStore.getState>['file'];
  currentFrame: Frame | undefined;
  interpolatedFrame: Frame | undefined;
  interpolatedNextFrame: Frame | undefined;
  interpolationFactor: number;
  interpolatedFrameKey: number;
  ghostFile: ReturnType<typeof useStore.getState>['ghostFile'];
  interpState: InterpolatedFrameState;
  liveStateRef: ReturnType<typeof useSmoothFramePlayback>['liveStateRef'];
  deviceMaxAtoms: number;
  deviceQualityTier: number;
  loadedAtomCount: number;
  center: [number, number, number];
  cameraDistance: number;
  cameraMinDistance: number;
  filterShellBaseRadius: number;
  bgTop: string;
  bgBottom: string;
  bgMedia: BgMedia;
  bgProcedural: BgPreset['procedural'] | undefined;
  bgAdjustments: BackgroundAssetAdjustments;
  bgStyle: 'linear' | 'radial' | 'spotlight';
  backdropShape: BackgroundBackdropShape;
  backdropPattern: BackgroundBackdropPattern;
  backdropRadius: number;
  interactedForFileRef: MutableRefObject<string | null>;
  activeVectorField: ReturnType<typeof detectFrameVectorFields>[number] | null;
  setVectorStats: (stats: VectorGlyphStats | null) => void;
}) {
  const colorMode = useStore(s => s.colorMode);
  const colorProperty = useStore(s => s.colorProperty);
  const vectorScale = useStore(s => s.vectorScale);
  const vectorDensity = useStore(s => s.vectorDensity);
  const materialPreset = useStore(s => s.materialPreset);
  const materialIntensity = useStore(s => s.materialIntensity);
  const rimLightIntensity = useStore(s => s.rimLightIntensity);
  const surfaceRoughness = useStore(s => s.surfaceRoughness);
  const surfacePolish = useStore(s => s.surfacePolish);
  const surfaceClearcoat = useStore(s => s.surfaceClearcoat);
  const keyLightAzimuth = useStore(s => s.keyLightAzimuth);
  const keyLightElevation = useStore(s => s.keyLightElevation);
  const fillLightAzimuth = useStore(s => s.fillLightAzimuth);
  const fillLightElevation = useStore(s => s.fillLightElevation);
  const rimLightAzimuth = useStore(s => s.rimLightAzimuth);
  const rimLightElevation = useStore(s => s.rimLightElevation);
  const fillLightColor = useStore(s => s.fillLightColor);
  const rimLightColor = useStore(s => s.rimLightColor);
  const colormap = useStore(s => s.colormap);
  const uniformAtomColor = useStore(s => s.uniformAtomColor);
  const elementColorOverrides = useStore(s => s.elementColorOverrides);
  const atomColorSource = useStore(s => s.atomColorSource);
  const postprocessPreset = useStore(s => s.postprocessPreset);
  const effectOverrides = useStore(s => s.effectOverrides);
  const floorShadowOn = specimenFloorShadowVisible(postprocessPreset, effectOverrides);
  const propertyEmissionStrength = useStore(s => s.propertyEmissionStrength);
  const annotations = useStore(s => s.annotations);
  const labelStyle = useStore(s => s.labelStyle);
  const knowledgeLabels = useStore(s => s.knowledgeLabels);
  const knowledgeLabelKinds = useStore(s => s.knowledgeLabelKinds);
  const showKnowledgeLabels = useStore(s => s.showKnowledgeLabels);
  const selectedAtoms = useStore(s => s.selectedAtoms);
  const frameIndex = useStore(s => s.frame);
  const measurementTool = useStore(s => s.measurementTool);
  const measurement = useStore(s => s.measurement);
  const highlightedNeighbors = useStore(s => s.highlightedNeighbors);
  const dimNonNeighbors = useStore(s => s.showNeighbors);
  const showCell = useStore(s => s.showCell);
  const showAxes = useStore(s => s.showAxes);
  const flythroughPreview = useStore(s => s.flythroughPreview);
  // Analytics: the first time a visitor moves the camera on each file.
  const trackInteraction = useCallback(() => {
    const f = useStore.getState().file;
    if (f && interactedForFileRef.current !== f.name) {
      interactedForFileRef.current = f.name;
      track(ANALYTICS_EVENTS.MOLECULE_INTERACTED, {
        atoms: f.trajectory.frames[0]?.natoms ?? 0,
      });
    }
  }, [interactedForFileRef]);
  const playing = useStore(s => s.playing);
  const showBonds = useStore(s => s.showBonds);
  const bondTolerance = useStore(s => s.bondTolerance);
  const bondProfile = useStore(s => s.bondProfile);
  const showBondContacts = useStore(s => s.showBondContacts);
  const useGpuBonds = useStore(s => s.useGpuBonds);
  const bondColorMode = useStore(s => s.bondColorMode);
  const atomScale = useStore(s => s.atomScale);
  const filterShellShape = useStore(s => s.filterShellShape);
  const filterShellPreset = useStore(s => s.filterShellPreset);
  const filterShellOpacity = useStore(s => s.filterShellOpacity);
  const filterShellRadius = useStore(s => s.filterShellRadius);
  const anomalyTracking = useStore(s => s.anomalyTracking);
  const atomTexture = useStore(s => s.atomTexture);
  const hiddenAtomTypes = useStore(s => s.hiddenAtomTypes);
  const atomTypeScales = useStore(s => s.atomTypeScales);
  const artifactSpecId = useStore(s => (
    s.exportRequest.type === 'image' ? s.exportRequest.specId : undefined
  ));
  const measurementFrame = file?.trajectory.frames[frameIndex];

  const hiddenAtomTypesKey = Array.from(hiddenAtomTypes).sort((a, b) => a - b).join(',');
  const hiddenTypeSet = useMemo(
    () => new Set(hiddenAtomTypes),
    // The key binds contents even if the store reuses the array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hiddenAtomTypesKey],
  );
  const visibleAnnotations = useMemo(
    () => annotations.filter((annotation) => atomIsVisible(currentFrame, hiddenTypeSet, annotation.atomIndex)),
    [annotations, currentFrame, hiddenTypeSet],
  );
  const trackedAtomIndices = useMemo(() => {
    const set = new Set<number>();
    for (const ann of visibleAnnotations) set.add(ann.atomIndex);
    return Array.from(set);
  }, [visibleAnnotations]);
  const visibleSelectedAtoms = useMemo(
    () => selectedAtoms.filter((atomIndex) => atomIsVisible(currentFrame, hiddenTypeSet, atomIndex)),
    [selectedAtoms, currentFrame, hiddenTypeSet],
  );
  const visibleHighlightedNeighbors = useMemo(
    () => new Set(Array.from(highlightedNeighbors).filter((atomIndex) => atomIsVisible(currentFrame, hiddenTypeSet, atomIndex))),
    [highlightedNeighbors, currentFrame, hiddenTypeSet],
  );

  const { etchTexture, etchAtomId } = useMemo<{
    etchTexture: THREE.CanvasTexture | null;
    etchAtomId: number | null;
  }>(() => {
    if (labelStyle !== 'etched' || visibleAnnotations.length === 0) {
      return { etchTexture: null, etchAtomId: null };
    }
    const newest = visibleAnnotations[visibleAnnotations.length - 1];
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);
    ctx.fillStyle = 'rgba(255,255,255,1)';
    ctx.font = 'bold 48px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(newest.text.slice(0, 16), 128, 128);
    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return { etchTexture: tex, etchAtomId: newest.atomIndex };
  }, [labelStyle, visibleAnnotations]);
  useEffect(() => () => { etchTexture?.dispose(); }, [etchTexture]);

  useMemo(() => {
    if (!colorProperty || !file || !activeVectorField) return;
    if (activeVectorField.magnitudeProperty === colorProperty) {
      for (const f of file.trajectory.frames) {
        if (f) ensureVectorMagnitude(f, activeVectorField);
      }
    }
  }, [colorProperty, file, activeVectorField]);

  const renderedFrame = interpolatedFrame ?? currentFrame;
  const bondRenderPlan = useMemo<{
    available: boolean;
    inferenceAllowed: boolean;
    cutoff: number;
    warning?: string;
  }>(() => {
    const fallbackCutoff = Math.min(6, 2 * 1.4 + bondTolerance);
    if (!showBonds || !renderedFrame) {
      return { available: false, inferenceAllowed: false, cutoff: fallbackCutoff };
    }
    if (renderedFrame.bonds.length > 0) {
      const validation = validateSourceBondTopology(renderedFrame);
      if (!validation.valid) {
        return {
          available: false,
          inferenceAllowed: false,
          cutoff: fallbackCutoff,
          warning: validation.reason,
        };
      }
      return { available: true, inferenceAllowed: false, cutoff: fallbackCutoff };
    }
    if (renderedFrame.distanceSemantics?.kind !== 'angstrom') {
      return { available: false, inferenceAllowed: false, cutoff: fallbackCutoff };
    }
    const maxR = maxCovalentRadiusForFrame(renderedFrame);
    if (maxR === undefined) {
      return { available: false, inferenceAllowed: false, cutoff: fallbackCutoff };
    }
    return {
      available: true,
      inferenceAllowed: true,
      cutoff: distanceBondCutoff(maxR, bondTolerance),
    };
  }, [bondTolerance, renderedFrame, showBonds]);

  useEffect(() => {
    if (bondRenderPlan.warning) {
      console.warn(`[Bonds] Refusing malformed source topology: ${bondRenderPlan.warning}.`);
    }
  }, [bondRenderPlan.warning]);

  // The frame's bond rule. Molecular frames get their graph synchronously
  // from the shared cache (the atom card, MCP and exports read the same one).
  // Resolved only while bonds can be drawn: the rule scans every atom of each
  // new frame, which a large trajectory with bonds hidden should not pay.
  const frameCount = file?.trajectory.totalFrames ?? file?.trajectory.frames.length ?? 0;
  const bondRecipe = useMemo(
    () => (bondRenderPlan.available && renderedFrame
      ? resolveFrameRecipe(renderedFrame, { profile: bondProfile, frameCount })
      : null),
    [bondRenderPlan.available, renderedFrame, bondProfile, frameCount],
  );
  const perceivedBonds = useMemo(
    () => (bondRenderPlan.available && renderedFrame && bondRecipe === MOLECULAR_RECIPE_ID
      ? getPerceivedBonds(renderedFrame, { recipe: MOLECULAR_RECIPE_ID, tolerance: bondTolerance })
      : null),
    [bondRenderPlan.available, renderedFrame, bondRecipe, bondTolerance],
  );
  // Stubs follow sticks; an s-block ion's dotted contacts reach much farther.
  const bondStubReach = useMemo(
    () => (perceivedBonds && renderedFrame
      ? molecularBondStubReach(renderedFrame, bondTolerance) ?? bondRenderPlan.cutoff
      : bondRenderPlan.cutoff),
    [perceivedBonds, renderedFrame, bondTolerance, bondRenderPlan.cutoff],
  );

  const clusterSourceFrame = playing ? undefined : currentFrame;
  const isLargeScene = Boolean(currentFrame && currentFrame.natoms >= LARGE_SCENE_ATOM_THRESHOLD);
  const fullyLoaded = Boolean(currentFrame && loadedAtomCount >= currentFrame.natoms);
  // CPU-backed browsers pay per-instance overhead for every impostor.
  // The ordinary static diagram can use a depth-buffered software raster
  // instead. Explicit effects and deterministic exports keep the full shader.
  const softwareDevice = useSoftwareAtoms();
  const look = useStore(s => s.exportRequest.type === null
    && !s.fullSceneEffects ? s.materialScene : null);
  const motion = usePlayStore(s => s.verb !== 'orbit' || s.displaced);
  const finish = useRemixStore(shownFinish);
  // An opening drawing uses ink even with the Illustrate switch off.
  // Retain the full program after first use to cover the outgoing fades.
  const ink = useStore(s => s.inkStyle !== 'off');
  const [artEnabled, enableArt] = useState(false);
  const trajectory = file?.trajectory;
  const drawing = useMemo(() => trajectory && opensInInk(trajectory), [trajectory]);
  const artEffects = artEnabled || ink || Boolean(finish) || drawing;
  useEffect(() => {
    if (artEffects) enableArt(true);
  }, [artEffects]);
  const staticScene = Boolean(
    currentFrame && frameCount === 1 && fullyLoaded && !playing && !interpolatedNextFrame && !ink
    && colorMode !== 'property' && atomTexture === 'none' && !effectOverrides
    && !activeVectorField && !ghostFile && !etchTexture && !motion && !finish
    && filterShellShape === 'off',
  );
  const diagram = look === 'blueprint' && postprocessPreset === 'diagram' && materialPreset === 'matte';
  const staticDiagram = staticScene && diagram && currentFrame!.natoms >= 100_000 && !bondRenderPlan.available;
  const software = softwareDevice && staticDiagram;
  // Keep native detail on capable hardware below the very-large tier.
  const fastNavigation = staticDiagram && (software || deviceQualityTier === 0 || currentFrame!.natoms >= 400_000);
  const AtomLayer = software ? SoftwareAtoms : AtomImpostors;
  const bakeLargeScene = isLargeScene && !software;
  const streaming = useStore(s => s.isStreamingFrames);
  const detail = atomLevelOfDetail({
    atomCount: currentFrame?.natoms ?? 0, fullyLoaded, playing, streaming,
  });
  // A disabled cluster job makes no worker or copies of the frame arrays.
  const clusters = useAtomClusters(clusterSourceFrame, {
    enabled: !software && detail.buildClusters,
    mobile: deviceQualityTier === 0,
    hiddenAtomTypes: hiddenTypeSet,
  });

  const clusterFadeNear = useMemo(() => {
    if (!file) return 300;
    const { min, max } = file.trajectory.globalBounds;
    const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    return diag * 3;
  }, [file]);
  const clusterFadeFar = useMemo(() => clusterFadeNear * 3.3, [clusterFadeNear]);

  // Per-atom occlusion for large scenes: computed off-thread from the paused
  // frame, kept during playback so the look does not pop when play starts.
  const occlusionRadius = useMemo(() => {
    if (!currentFrame || !bakeLargeScene) return 0;
    const maxCovalent = currentFrame.distanceSemantics?.kind === 'angstrom'
      ? maxCovalentRadiusForFrame(currentFrame)
      : undefined;
    return suggestOcclusionRadius(maxCovalent, currentFrame.positions, currentFrame.natoms);
  }, [currentFrame, bakeLargeScene]);
  const atomOcclusion = useAtomOcclusion(clusterSourceFrame, {
    enabled: bakeLargeScene && fullyLoaded && occlusionRadius > 0,
    radius: occlusionRadius,
  });
  // Contact occlusion (the Contact look): every atom's nearest neighbours,
  // shaded per pixel as analytic sphere occlusion. Phones get crevices back
  // without screen-space AO; desktops get them stable under GTAO. Baked from
  // the paused frame (kept while playing), synchronously for small molecules.
  // Phones stop earlier: each pixel walks eight neighbours, and a large
  // structure at phone DPR is mostly small atoms the density bake reads.
  const contactMaxAtoms = deviceQualityTier === 0 ? CONTACT_OCCLUSION_MOBILE_MAX_ATOMS : CONTACT_OCCLUSION_MAX_ATOMS;
  const contactEligible = Boolean(
    currentFrame
    && currentFrame.natoms <= contactMaxAtoms
    && fullyLoaded,
  );
  const contactRange = useMemo(() => {
    if (!currentFrame || !contactEligible) return 0;
    const maxRadius = displayRadiusRangeForFrame(currentFrame).max * Math.max(1, atomScale);
    return suggestContactRange(
      maxRadius,
      currentFrame.distanceSemantics?.kind === 'angstrom',
      currentFrame.positions,
      currentFrame.natoms,
    );
  }, [currentFrame, contactEligible, atomScale]);
  const contact = useContactOcclusion(clusterSourceFrame, {
    enabled: contactEligible && contactRange > 0,
    range: contactRange,
  });
  // Sticks darken where they enter a ball: the smallest ball, so no visible
  // stick darkens past it.
  const junctionRadius = contactEligible && currentFrame
    ? displayRadiusRangeForFrame(currentFrame).min * atomScale
    : 0;
  // The Specimen floor shadow: under every molecule (the filter shell has its
  // own), off for the flat Diagram figure.
  const filterShellOn = filterShellShape !== 'off' && filterShellOpacity > 0;
  const shadowFrameBounds = file?.trajectory.globalBounds;
  const shadowCell = showCell ? currentFrame?.boxBounds : undefined;
  const shadowRadius = floorShadowOn && currentFrame ? displayRadiusRangeForFrame(currentFrame).max * atomScale : 0;
  const specimenShadow = useMemo(() => {
    if (!currentFrame || !shadowFrameBounds || filterShellOn || !floorShadowOn) return null;
    const cellFloor = shadowCell
      ? {
        x: (shadowCell[0] + shadowCell[1]) / 2,
        y: shadowCell[2],
        z: (shadowCell[4] + shadowCell[5]) / 2,
        dx: shadowCell[1] - shadowCell[0],
        dz: shadowCell[5] - shadowCell[4],
      }
      : null;
    return specimenShadowPlacement(shadowFrameBounds, shadowRadius, cellFloor);
    // currentFrame only gates presence; placement follows the global bounds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(currentFrame), shadowFrameBounds, filterShellOn, floorShadowOn, shadowCell, shadowRadius]);
  const atomCullPixelRadius = software
    ? 0
    : clusters
      ? detail.clusteredPixelRadius
      : detail.cullPixelRadius;

  const [spatialHash, setSpatialHash] = useState<SpatialHash3D | null>(null);
  const atomPickingEnabled = Boolean(
    currentFrame && currentFrame.natoms <= MAX_INTERACTIVE_PICKING_ATOMS,
  );
  useEffect(() => {
    if (playing || !atomPickingEnabled) setSpatialHash(null);
  }, [playing, atomPickingEnabled]);
  // The drawn bonds, for the picker (sticks occlude atoms; a hit picks the
  // half's atom). Reported only while the picker can be mounted, so a
  // trajectory's per-frame bond sets never re-render the scene.
  const [drawn, setDrawn] = useState<{ frame: Frame; bonds: PickBonds } | null>(null);
  const reportDrawnBonds = useCallback((bonds: PickBonds | null) => {
    setDrawn(bonds && renderedFrame ? { frame: renderedFrame, bonds } : null);
  }, [renderedFrame]);
  const pickBonds = drawn && drawn.frame === renderedFrame ? drawn.bonds : null;
  const bondsDrawn = Boolean(bondRenderPlan.available && renderedFrame && loadedAtomCount >= renderedFrame.natoms);
  // A few large, lit spheres can be more expensive than thousands of small
  // ones on software adapters. Use the exact drawn bonds, never re-infer.
  const specimen = look === 'specimen' && (materialPreset === 'plastic' || materialPreset === 'default')
    && (postprocessPreset === 'paper' || postprocessPreset === 'editorial' || postprocessPreset === 'studio');
  // CPU-backed browsers can spend seconds baking an environment map for
  // a single sphere. Use the phone's analytic lighting on the plain looks.
  // Full effects, authored textures, other looks and captures keep their tier.
  const plainLighting = useStore(s => s.environmentPreset === 'softbox' || s.environmentPreset === 'none');
  const analyticLighting = softwareDevice && plainLighting && (specimen || diagram) && !effectOverrides
    && atomTexture === 'none' && !finish;
  const atomQualityTier: AtomQualityTier = analyticLighting || deviceQualityTier === 0
    ? 0 : deviceQualityTier === 1 ? 1 : 2;
  const moleculeNavigation = softwareDevice && staticScene && currentFrame === renderedFrame && (specimen || diagram)
    && currentFrame!.natoms < 100_000 && bondColorMode === 'type'
    && bgMedia.kind === 'gradient' && !bgProcedural && bgTop === bgBottom
    && backdropShape === 'dome' && backdropPattern === 'image'
    && bgAdjustments.opacity === 1 && bgAdjustments.brightness === 1
    && bgAdjustments.saturation === 1 && bgAdjustments.contrast === 1
    && !showCell && !measurement
    && !visibleAnnotations.length && !highlightedNeighbors.size && !flythroughPreview;
  const ghostFrame = ghostFile
    ? ghostFile.trajectory.frames[Math.min(interpState.frameIndex, Math.max(ghostFile.trajectory.totalFrames - 1, 0))]
    : null;

  const transmissionActive = Boolean(
    materialPreset === 'transmission'
    && currentFrame
    && currentFrame.natoms <= MAX_TRANSMISSION_ATOMS,
  );
  // Pick against the same source in either renderer. Switching looks or
  // finishing a bake does not change that source, so keep its grid.
  useAtomPickingHash(
    renderedFrame?.positions,
    resolveLoadedAtomCount(renderedFrame?.natoms ?? 0, loadedAtomCount),
    !transmissionActive && !playing && atomPickingEnabled ? setSpatialHash : undefined,
  );
  // Execution-class receipt: the renderer fingerprint must carry the
  // effective transmission quality while this renderer is mounted, since its
  // tier-derived samples/resolution change raster bytes.
  useEffect(() => {
    if (!transmissionActive) return;
    reportActiveTransmissionQuality(transmissionQuality(deviceQualityTier));
    return () => reportActiveTransmissionQuality(null);
  }, [transmissionActive, deviceQualityTier]);

  return (
    <>
      <ExportManager />
      <AppBackground
        top={bgTop}
        bottom={bgBottom}
        style={bgStyle}
        media={bgMedia}
        procedural={bgProcedural}
        adjustments={bgAdjustments}
        center={center}
        distance={cameraDistance}
        backdropShape={backdropShape}
        backdropPattern={backdropPattern}
        backdropRadius={backdropRadius}
      />
      <RemixBackdropFade />
      <SceneLighting samplesEnvironment={transmissionActive ||
        Boolean(renderedFrame && !software && resolveAtomQualityTier(atomQualityTier, renderedFrame.natoms) > 0)} />

      {currentFrame && (
        <group>
          <MoleculeFilterShell
            center={center}
            radius={filterShellBaseRadius}
            shape={filterShellShape}
            preset={filterShellPreset}
            opacity={filterShellOpacity}
            radiusScale={filterShellRadius}
          />
          {filterShellShape !== 'off' && filterShellOpacity > 0 && (
            <MoleculeShadow
              center={center}
              moleculeRadius={filterShellBaseRadius}
              shellRadius={Math.max(0.5, filterShellBaseRadius * filterShellRadius)}
              azimuthDeg={keyLightAzimuth}
              elevationDeg={keyLightElevation}
              opacity={0.5}
            />
          )}
          {(fastNavigation || moleculeNavigation) && (
            <NavigationLayer
              frame={currentFrame}
              bonds={moleculeNavigation ? (bondsDrawn ? pickBonds : null) : undefined}
              active={() => getCameraRig()?.isBusy?.() ?? false}
              background={`linear-gradient(90deg, ${bgTop}, ${bgBottom})`}
              selected={visibleSelectedAtoms}
              scale={atomScale}
              hiddenAtomTypes={hiddenTypeSet}
              atomTypeScales={atomTypeScales}
              colorMode={colorMode}
              colormap={colormap}
              uniformColor={uniformAtomColor}
              elementColorOverrides={elementColorOverrides}
              atomColorSource={atomColorSource}
            />
          )}
          {fieldLayer && onFieldStatus && (
            <LiveField frame={currentFrame} layer={fieldLayer} selected={visibleSelectedAtoms[0]} onStatus={onFieldStatus} />
          )}
          <AnomalyTracker frame={currentFrame} colorProperty={colorProperty} active={anomalyTracking} />
          {ghostFrame && <GhostAtoms frame={ghostFrame} scale={atomScale * 0.34} />}
          {transmissionActive ? (
            <AtomsTransmission
              frame={interpolatedFrame ?? currentFrame}
              nextFrame={interpolatedNextFrame}
              interpolationFactor={interpolationFactor}
              frameIndex={interpolatedFrameKey}
              liveStateRef={liveStateRef}
              colorMode={colorMode}
              colorProperty={colorProperty ?? undefined}
              colormap={colormap}
              uniformColor={uniformAtomColor}
              elementColorOverrides={elementColorOverrides}
              atomColorSource={atomColorSource}
              scale={atomScale}
              loadedAtomCount={loadedAtomCount}
              hiddenAtomTypes={hiddenAtomTypes}
              atomTypeScales={atomTypeScales}
              materialIntensity={materialIntensity}
              surfaceRoughness={surfaceRoughness}
              surfaceClearcoat={surfaceClearcoat}
              atomTexture={atomTexture}
              qualityTier={deviceQualityTier}
              onSpatialHash={!playing && atomPickingEnabled ? setSpatialHash : undefined}
              artifactSpecId={artifactSpecId}
            />
          ) : (
          <AtomLayer
            frame={interpolatedFrame ?? currentFrame!}
            nextFrame={interpolatedNextFrame}
            interpolationFactor={interpolationFactor}
            frameIndex={interpolatedFrameKey}
            liveStateRef={liveStateRef}
            colorMode={colorMode}
            colorProperty={colorProperty ?? undefined}
            colormap={colormap}
            uniformColor={uniformAtomColor}
            elementColorOverrides={elementColorOverrides}
            atomColorSource={atomColorSource}
            scale={atomScale}
            maxAtoms={deviceMaxAtoms}
            loadedAtomCount={loadedAtomCount}
            hiddenAtomTypes={hiddenTypeSet}
            atomTypeScales={atomTypeScales}
            materialPreset={materialPreset}
            materialIntensity={materialIntensity}
            rimLightIntensity={rimLightIntensity}
            surfaceRoughness={surfaceRoughness}
            surfacePolish={surfacePolish}
            surfaceClearcoat={surfaceClearcoat}
            keyLightAzimuth={keyLightAzimuth}
            keyLightElevation={keyLightElevation}
            fillLightAzimuth={fillLightAzimuth}
            fillLightElevation={fillLightElevation}
            rimLightAzimuth={rimLightAzimuth}
            rimLightElevation={rimLightElevation}
            fillLightColor={fillLightColor}
            rimLightColor={rimLightColor}
            atomTexture={atomTexture}
            propertyEmissionStrength={propertyEmissionStrength}
            etchTexture={etchTexture}
            etchAtomId={etchAtomId}
            artifactSpecId={artifactSpecId}
            qualityTier={atomQualityTier}
            artEffects={artEffects}
            cullPixelRadius={atomCullPixelRadius}
            occlusion={atomOcclusion}
            occlusionStrength={ATOM_OCCLUSION_STRENGTH}
            contactOcclusion={contact.bake}
            occlusionPending={contact.pending}
            bondStubRadius={bondRenderPlan.available ? BOND_RADIUS : 0}
            bondStubReach={bondStubReach}
          />
          )}
          {activeVectorField && (
            <VectorGlyphs
              frame={interpolatedFrame ?? currentFrame!}
              nextFrame={interpolatedNextFrame}
              interpolationFactor={interpolationFactor}
              frameIndex={interpolatedFrameKey}
              liveStateRef={liveStateRef}
              field={activeVectorField}
              scale={vectorScale}
              density={vectorDensity}
              colormap={colormap}
              hiddenAtomTypes={hiddenAtomTypes}
              onStats={setVectorStats}
              artifactSpecId={artifactSpecId}
            />
          )}
          {clusters && (
            <AtomClusters clusters={clusters} fadeNear={clusterFadeNear} fadeFar={clusterFadeFar} />
          )}
          {bondsDrawn && renderedFrame && <BondImpostors
            frame={renderedFrame}
            nextFrame={interpolatedNextFrame}
            interpolationFactor={interpolationFactor}
            frameIndex={interpolatedFrameKey}
            liveStateRef={liveStateRef}
            qualityTier={atomQualityTier}
            artEffects={artEffects}
            cullPixelRadius={atomCullPixelRadius}
            maxBondLength={bondRenderPlan.cutoff}
            tolerance={bondTolerance}
            colormap={colormap}
            colorMode={colorMode}
            colorProperty={colorProperty ?? undefined}
            uniformColor={uniformAtomColor}
            elementColorOverrides={elementColorOverrides}
            radius={BOND_RADIUS}
            opacity={0.85}
            junctionRadius={junctionRadius}
            junctionStrength={DEFAULT_CONTACT_OCCLUSION_STRENGTH}
            materialPreset={materialPreset}
            rimLightIntensity={rimLightIntensity}
            surfaceRoughness={surfaceRoughness}
            surfacePolish={surfacePolish}
            surfaceClearcoat={surfaceClearcoat}
            fillLightColor={fillLightColor}
            rimLightColor={rimLightColor}
            keyLightAzimuth={keyLightAzimuth}
            keyLightElevation={keyLightElevation}
            fillLightAzimuth={fillLightAzimuth}
            fillLightElevation={fillLightElevation}
            rimLightAzimuth={rimLightAzimuth}
            rimLightElevation={rimLightElevation}
            visible
            bondColorMode={bondColorMode}
            useGpu={useGpuBonds}
            inferenceAllowed={bondRenderPlan.inferenceAllowed}
            atomColorSource={atomColorSource}
            hiddenAtomTypes={hiddenTypeSet}
            sourceKey={file?.trajectory ?? null}
            singleFrame={frameCount === 1 && fullyLoaded && !streaming && !interpolatedNextFrame}
            recipe={bondRecipe}
            perceivedBonds={perceivedBonds}
            showBondContacts={showBondContacts}
            artifactSpecId={artifactSpecId}
            onBondsUpdate={reportBonds}
            onGpuStatusChange={reportGpuStatus}
            onDrawnBonds={!playing && atomPickingEnabled ? reportDrawnBonds : undefined}
          />}
          {showCell && <SimulationCell bounds={currentFrame.boxBounds} color="#1e3050" opacity={0.3} />}

          {specimenShadow && (
            <SpecimenShadow
              atomCount={currentFrame.natoms}
              frame={interpolatedFrame ?? currentFrame}
              hiddenAtomTypes={hiddenTypeSet}
              placement={specimenShadow}
              opacity={specimenShadowOpacity(postprocessPreset)}
              playing={playing}
              keyLightAzimuth={keyLightAzimuth}
              keyLightElevation={keyLightElevation}
            />
          )}

          {visibleAnnotations.length > 0 && (
            <Suspense fallback={null}>
              <AnnotationsLayer
                frame={currentFrame}
                annotations={visibleAnnotations}
                style={labelStyle}
                onDismiss={(id) => useStore.getState().removeAnnotation(id)}
              />
            </Suspense>
          )}
          {showKnowledgeLabels && knowledgeLabels.length > 0 && knowledgeLabelKinds.size > 0 && (
            <Suspense fallback={null}>
              <KnowledgeLabelsLayer
                labels={knowledgeLabels}
                visibleKinds={knowledgeLabelKinds}
                frame={currentFrame}
              />
            </Suspense>
          )}
          <AtomFeedback
            hiddenTypes={hiddenTypeSet}
            frame={currentFrame}
            selectedAtoms={visibleSelectedAtoms}
            atomScale={atomScale}
            atomTypeScales={atomTypeScales}
            // A renderer without the impostor glow keeps the hover ring.
            showHoverRing={transmissionActive || software}
            highlightedNeighbors={visibleHighlightedNeighbors}
            dimNonNeighbors={dimNonNeighbors}
          />
          {measurementFrame && <MeasurementLayer
            frame={measurementFrame}
            frameIndex={frameIndex}
            measurement={measurement}
            hiddenAtomTypes={hiddenTypeSet}
            playing={playing}
          />}
          {visibleSelectedAtoms.length > 0 && (
            <Suspense fallback={null}>
              <AtomInfoHUD
                frame={currentFrame}
                selectedAtoms={visibleSelectedAtoms}
                activeProperty={colorProperty ?? undefined}
                onDismissCard={(atomIndex) => useStore.getState().setSelectedAtoms(
                  (prev) => prev.filter(idx => idx !== atomIndex),
                )}
              />
            </Suspense>
          )}
          <CameraFocus frame={currentFrame} enabled={!flythroughPreview} />
          <PlayLayer
            frame={currentFrame}
            center={center}
            transmissionActive={transmissionActive || software}
            playing={playing}
          />
          {/* Labels, rings, the card anchor, measurements and trails ride display motion. */}
          <DisplayFollowDriver enabled={!transmissionActive && !software} />
          <FoilDriver />
          <InkLookDriver />
          <CameraToys frame={currentFrame} />
          <ReplayDirector frame={currentFrame} center={center} />
          <AtomTrails
            frame={currentFrame}
            frameKey={interpolatedFrameKey}
            historyKey={file?.trajectory ?? currentFrame}
            atomIndices={trackedAtomIndices}
          />

          {!playing && atomPickingEnabled && spatialHash && (
            <AtomPicker
              // What the atom layer draws: its frame, radii, count and cull,
              // the impostor's hover swell (the glass layer has none) and
              // the drawn bonds.
              frame={renderedFrame ?? currentFrame}
              spatialHash={spatialHash}
              hiddenAtomTypes={hiddenAtomTypes}
              atomScale={atomScale}
              atomTypeScales={atomTypeScales}
              loadedAtomCount={loadedAtomCount}
              maxAtoms={transmissionActive ? undefined : deviceMaxAtoms}
              cullPixelRadius={transmissionActive ? 0 : atomCullPixelRadius}
              swell={!transmissionActive && !software}
              bonds={bondsDrawn ? pickBonds : null}
              enabled={!measurementTool || Boolean(measurementFrame)}
              onClick={(atomIndex, info?: { shiftKey: boolean }) => {
                if (atomIndex == null) return;
                if (measurementTool) {
                  const state = useStore.getState();
                  const source = state.file?.trajectory.frames[state.frame];
                  if (!source) return;
                  const indices = resolveMeasurementAtomIndices(source, state.frame, state.measurement);
                  const slot = state.measurementTarget ?? indices.length;
                  if (indices.some((value, i) => value === atomIndex && i !== slot)) return;
                  indices[Math.min(slot, indices.length)] = atomIndex;
                  const next = captureMeasurement(source, state.frame, measurementTool, indices);
                  const done = next.atoms.length === requiredMeasurementAtoms(measurementTool);
                  useStore.setState({ measurement: next, measurementTarget: null,
                    measurementTool: done ? null : measurementTool, selectedAtoms: [] });
                  return;
                }
                const isAnnotate = !measurementTool
                  && (info?.shiftKey ?? (window as any).__atlasShiftHeld === true);
                if (isAnnotate) {
                  const text = window.prompt('Annotation text', `atom #${atomIndex}`);
                  if (text && text.trim()) {
                    useStore.getState().addAnnotation(atomIndex, text.trim());
                  }
                }
                if (!isAnnotate && !measurementTool) emitIntent({ type: 'atom.tap', atomIndex });
              }}
              onHover={(atomIndex) => useStore.getState().setHoveredAtom(atomIndex)}
              selectionMode={measurementTool ? 'measure' : 'single'}
              maxMeasureAtoms={measurementTool ? requiredMeasurementAtoms(measurementTool) : 4}
              onSelect={(indices) => {
                const state = useStore.getState();
                if (!measurementTool) {
                  markCanvasSelection();
                  state.setSelectedAtoms(indices);
                  return;
                }
                // Measurement taps are handled above; blank taps preserve the pair.
              }}
            />
          )}
        </group>
      )}

      {showAxes && (
        <AxesGizmo
          // Bottom right: the Clear view pill and the phone command deck own
          // the bottom-left corner (global.css lifts it above the deck).
          alignment="bottom-right"
          margin={[62, 62]}
          axisColors={['#ff4060', '#40ff80', '#4080ff']}
          labelColor="white"
        />
      )}

      {/* Room for phone sheets and the atom card: a display-only framing. */}
      <ViewInsetDriver bounds={file?.trajectory.globalBounds ?? null} />

      {ORBIT_FALLBACK ? (
        <OrbitControls
          makeDefault
          enabled={!flythroughPreview}
          target={center}
          enableDamping
          dampingFactor={0.08}
          rotateSpeed={0.5}
          panSpeed={0.4}
          zoomSpeed={0.8}
          minDistance={cameraMinDistance}
          maxDistance={cameraDistance * 6}
          onStart={trackInteraction}
          onEnd={(e: any) => {
            if (e?.target?.object && e?.target?.target) {
              useStore.getState().setCameraState(
                e.target.object.position.toArray(),
                e.target.target.toArray(),
              );
            }
          }}
        />
      ) : (
        <LupiCameraRig
          center={center}
          minDistance={cameraMinDistance}
          maxDistance={cameraDistance * 6}
          enabled={!flythroughPreview}
          onFirstInteraction={trackInteraction}
        />
      )}

      <ScenePostprocessing />
    </>
  );
}
