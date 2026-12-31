export type RenderFormatV1 = 'png' | 'jpeg' | 'webp' | 'glb' | 'usdz';
export type RenderRasterFormatV1 = 'png' | 'jpeg' | 'webp';
export type RenderModelFormatV1 = 'glb' | 'usdz';
export type RenderAlphaModeV1 = 'opaque' | 'transparent' | 'not-applicable';

export interface RenderFormatRuleV1 {
  readonly kind: 'raster' | 'model';
  readonly mimeType: string;
  readonly extension: string;
  readonly alphaModes: readonly RenderAlphaModeV1[];
  readonly dimensions: 'required' | 'forbidden';
}

/** Contract-level format rules. Renderer capabilities may narrow these rules. */
export const RENDER_FORMAT_RULES_V1 = {
  png: {
    kind: 'raster',
    mimeType: 'image/png',
    extension: 'png',
    alphaModes: ['opaque', 'transparent'],
    dimensions: 'required',
  },
  jpeg: {
    kind: 'raster',
    mimeType: 'image/jpeg',
    extension: 'jpg',
    alphaModes: ['opaque'],
    dimensions: 'required',
  },
  webp: {
    kind: 'raster',
    mimeType: 'image/webp',
    extension: 'webp',
    alphaModes: ['opaque', 'transparent'],
    dimensions: 'required',
  },
  glb: {
    kind: 'model',
    mimeType: 'model/gltf-binary',
    extension: 'glb',
    alphaModes: ['not-applicable'],
    dimensions: 'forbidden',
  },
  usdz: {
    kind: 'model',
    mimeType: 'model/vnd.usdz+zip',
    extension: 'usdz',
    alphaModes: ['not-applicable'],
    dimensions: 'forbidden',
  },
} as const satisfies Readonly<Record<RenderFormatV1, RenderFormatRuleV1>>;
