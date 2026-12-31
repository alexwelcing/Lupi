import type { DeviceTier } from '../deviceCapabilities';
import {
  POSTPROCESS_PRESETS,
  reduceForMobile,
  reduceForPlayback,
  scalePreset,
  type PostprocessPresetConfig,
  type PostprocessPresetId,
} from './presets';

/** Pause expensive depth and glow passes by default on constrained renderers. */
export function isReducedPostTier(tier: DeviceTier, software = false): boolean {
  return software || tier === 'mobile' || tier === 'low';
}

/** Overrides belong to one recipe. Changing recipes cannot accidentally inherit
 * a different recipe's focus or exposure. Legacy URL flags remain compatible. */
export interface EffectOverrides {
  preset: PostprocessPresetId;
  shadows?: boolean;
  shadowStrength?: number;
  glow?: boolean;
  glowStrength?: number;
  focus?: boolean;
  autofocus?: boolean;
  focusDistance?: number;
  vignette?: boolean;
  vignetteStrength?: number;
  toneMapping?: PostprocessPresetConfig['toneMapping'];
}

export function resolveEffects(id: PostprocessPresetId, overrides: EffectOverrides | null): PostprocessPresetConfig {
  const base = POSTPROCESS_PRESETS[id] ?? POSTPROCESS_PRESETS.studio;
  if (!overrides || overrides.preset !== id) return base;
  return {
    ...base,
    ssao: { ...base.ssao, enabled: overrides.shadows ?? base.ssao.enabled, intensity: overrides.shadowStrength ?? base.ssao.intensity },
    bloom: { ...base.bloom, enabled: overrides.glow ?? base.bloom.enabled, intensity: overrides.glowStrength ?? base.bloom.intensity },
    dof: { ...base.dof, enabled: overrides.focus ?? base.dof.enabled, auto: overrides.autofocus ?? base.dof.auto, focusDistance: overrides.focusDistance ?? base.dof.focusDistance },
    vignette: { ...base.vignette, enabled: overrides.vignette ?? base.vignette.enabled, darkness: overrides.vignetteStrength ?? base.vignette.darkness },
    toneMapping: overrides.toneMapping ?? base.toneMapping,
  };
}

export function sanitizeEffectOverrides(input: unknown): EffectOverrides | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  if (typeof value.preset !== 'string' || !Object.hasOwn(POSTPROCESS_PRESETS, value.preset)) return null;
  const result: EffectOverrides = { preset: value.preset as PostprocessPresetId };
  for (const key of ['shadows', 'glow', 'focus', 'autofocus', 'vignette'] as const) {
    if (typeof value[key] === 'boolean') result[key] = value[key];
  }
  for (const [key, max] of [['shadowStrength', 4], ['glowStrength', 4], ['focusDistance', 10000], ['vignetteStrength', 1]] as const) {
    if (typeof value[key] === 'number' && Number.isFinite(value[key])) result[key] = Math.max(0, Math.min(max, value[key]));
  }
  if (value.toneMapping === 'aces' || value.toneMapping === 'reinhard' || value.toneMapping === 'neutral' || value.toneMapping === 'none') result.toneMapping = value.toneMapping;
  return result;
}

export interface ActivePostprocessInput {
  presetId: PostprocessPresetId;
  intensity: number;
  overrides: EffectOverrides | null;
  playing: boolean;
  /** Phone, low-power or software budget (reduceForMobile), unless the user asked for full effects. */
  reduced: boolean;
  /**
   * The Illustrate look is on and at rest (inkPhase is 'ink'): the drawing
   * carries its own shading, so the recipe steps aside (inkRecipe). While
   * the look changes the lit recipe stays, and the graph rests it pixel by
   * pixel where the ink is (PostStructure.inkFade).
   */
  ink?: boolean;
}

/** Where the Illustrate look stands for the recipe: lit or ink at rest, or changing between them. */
export type InkPhase = 'lit' | 'ink' | 'changing';

/**
 * The phase of the live look: the store's look (`ink`, a drawing) against
 * the live drawing's mix (`uInkMix`) and whether a Light Fuse burns. It is
 * 'changing' through a fade or a fuse, and through Ink-to-Light's hand-off
 * drawing (lit in the store, inked on screen).
 */
export function inkPhase(ink: boolean, mix: number, fusing: boolean): InkPhase {
  if (fusing) return 'changing';
  if (ink && mix >= 1) return 'ink';
  if (!ink && mix <= 0) return 'lit';
  return 'changing';
}

/**
 * The recipe under the Illustrate look: no ambient occlusion (the impostors'
 * baked occlusion shades the drawing, and screen-space AO would shimmer as
 * it spins), no glow, defocus or vignette, and no tone mapping, so the flat
 * colours and the ink reach the screen exactly. The live view keeps FXAA,
 * which smooths the ink; an export takes the raw path (captureLook.ts).
 * The preset, intensity and overrides stay as they were: turning ink off
 * gives the same recipe back.
 */
export function inkRecipe(config: PostprocessPresetConfig): PostprocessPresetConfig {
  return {
    ...config,
    ssao: { ...config.ssao, enabled: false },
    bloom: { ...config.bloom, enabled: false },
    dof: { ...config.dof, enabled: false },
    vignette: { ...config.vignette, enabled: false },
    toneMapping: 'none',
  };
}

/** The recipe the viewer renders: preset + overrides, scaled by intensity,
 *  cheapened for playback, then bounded by the device budget (and set aside
 *  under the Illustrate look). */
export function resolveActivePostprocess(input: ActivePostprocessInput): PostprocessPresetConfig {
  const scaled = scalePreset(resolveEffects(input.presetId, input.overrides), input.intensity);
  const playback = input.playing ? reduceForPlayback(scaled) : scaled;
  const budget = input.reduced ? reduceForMobile(playback) : playback;
  return input.ink ? inkRecipe(budget) : budget;
}
