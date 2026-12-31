import * as THREE from 'three/webgpu';
import { log, mix, positionGeometry, texture, texture3D, uniform, uv, varying, vec2, vec4 } from 'three/tsl';
import type { NeutralGrid } from '@atlas/core/subatomic';
import { fieldPixels, OVERLAY_STYLES, RAMPS, RAMP_SIZE, rasterSlice, textureAxes, type FieldLayer, type Slice } from './fieldSlice';
import type { Section } from './volume';

// Half-floats support hardware linear filtering without requiring WebGPU's
// optional float32-filterable feature. Only the display is narrowed. A
// point nucleus can hit +∞ exactly, so bound it before interpolation.
function pack(out: Uint16Array, { density, potential }: Pick<Section, 'density' | 'potential'>) {
  for (let i = 0; i < density.length; i++) {
    out[2*i] = THREE.DataUtils.toHalfFloat(Math.min(65504, density[i]));
    out[2*i+1] = THREE.DataUtils.toHalfFloat(Number.isFinite(potential[i])
      ? Math.min(65504, potential[i]) : OVERLAY_STYLES.potential.limit);
  }
}

export function createFieldSurface(grid: NeutralGrid) {
  const [nx, ny, nz] = grid.shape;
  const data = new Uint16Array(2*nx*ny*nz);
  pack(data, grid);
  const volume = new THREE.Data3DTexture(data, nz, ny, nx);
  volume.format = THREE.RGFormat;
  volume.type = THREE.HalfFloatType;
  const pixels = fieldPixels(grid.atomCount);
  const detailData = new Uint16Array(2*pixels*pixels);
  const detail = new THREE.DataTexture(detailData, pixels, pixels, THREE.RGFormat, THREE.HalfFloatType);
  for (const map of [volume, detail]) {
    map.minFilter = map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
  }
  const colors = new Uint32Array(2*RAMP_SIZE);
  colors.set(RAMPS.density);
  colors.set(RAMPS.potential, RAMP_SIZE);
  const palette = new THREE.DataTexture(new Uint8Array(colors.buffer), RAMP_SIZE, 2);
  palette.colorSpace = THREE.SRGBColorSpace;
  palette.needsUpdate = true;

  const center = uniform(new THREE.Vector3()), right = uniform(new THREE.Vector3()), up = uniform(new THREE.Vector3());
  const coverage = uniform(new THREE.Vector2());
  const direct = uniform(0), channel = uniform(0), gain = uniform(1), normalization = uniform(1);
  // Perspective rays intersect a screen-parallel plane affinely, so a
  // single fullscreen triangle pair needs just three transformed axes.
  const offsets = uv().sub(.5);
  const coords = varying(center.add(right.mul(offsets.x)).add(up.mul(offsets.y)));
  const coarse = texture3D(volume, coords);
  const fine = texture(detail, offsets.mul(coverage).add(.5));
  const pair = mix(coarse.rg, fine.rg, direct);
  const value = mix(pair.r, pair.g, channel);
  const t = log(value.mul(gain).add(1)).mul(normalization).clamp(0, 1);
  const lookup = vec2(t.mul(RAMP_SIZE - 1).add(.5).div(RAMP_SIZE), channel.mul(.5).add(.25));
  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, depthTest: false, toneMapped: false, fog: false,
  });
  material.vertexNode = vec4(positionGeometry.xy, .5, 1);
  material.colorNode = texture(palette, lookup);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.name = 'lupi-field-overlay';
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 100;
  mesh.raycast = () => {};

  let buffer: CanvasRenderingContext2D | null = null;
  let motion: { image: ImageData; words: Uint32Array } | undefined;
  return {
    mesh, pixels,
    setPlane(slice: Slice) {
      const axes = textureAxes(grid, slice);
      center.value.fromArray(axes.center);
      right.value.fromArray(axes.right);
      up.value.fromArray(axes.up);
      const side = slice.plane.step * pixels;
      // Worker rows start at the top. Crop the square section to the live
      // viewport without stretching the physical pixel spacing.
      coverage.value.set(slice.spanX/side, -slice.spanY/side);
      direct.value = 0;
    },
    setLayer(layer: FieldLayer) {
      const style = OVERLAY_STYLES[layer];
      channel.value = layer === 'density' ? 0 : 1;
      gain.value = 1 / style.scale;
      normalization.value = 1 / Math.log1p(style.limit / style.scale);
    },
    setDetail(section: Section) {
      pack(detailData, section);
      detail.needsUpdate = true;
      direct.value = 1;
    },
    get refined() { return direct.value === 1; },
    drawMotion(ctx: CanvasRenderingContext2D, layer: FieldLayer, slice: Slice) {
      const { width, height } = ctx.canvas;
      if (!(width && height)) return;
      const scale = Math.min(1, 192/Math.max(width, height));
      const w = Math.max(1, Math.round(width*scale)), h = Math.max(1, Math.round(height*scale));
      buffer ??= document.createElement('canvas').getContext('2d');
      if (!buffer) return;
      if (motion?.image.width !== w || motion.image.height !== h) {
        buffer.canvas.width = w;
        buffer.canvas.height = h;
        const image = buffer.createImageData(w, h);
        motion = { image, words: new Uint32Array(image.data.buffer) };
      }
      rasterSlice(motion.words, w, h, grid, layer, slice);
      buffer.putImageData(motion.image, 0, 0);
      ctx.save();
      ctx.resetTransform();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(buffer.canvas, 0, 0, width, height);
      ctx.restore();
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
      volume.dispose();
      detail.dispose();
      palette.dispose();
    },
  };
}
