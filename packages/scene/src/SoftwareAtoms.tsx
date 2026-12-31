import { useEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber/webgpu';
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { positionLocal, texture, uv, vec4 } from 'three/tsl';
import type { AtomsOptimizedProps } from './AtomsOptimized';
import { useLupiCommitFrames } from './frameDemand';
import { rasterSpheres, sphereSources, sphereStyles } from './sphereRaster';

const softwareByRenderer = new WeakMap<object, boolean>();

// Check the active backend after init. Masked or unknown names keep hardware defaults.
export function isSoftwareRenderer(renderer: { backend: unknown }): boolean {
  const known = softwareByRenderer.get(renderer);
  if (known !== undefined) return known;
  type AdapterInfo = { architecture?: string; description?: string; isFallbackAdapter?: boolean };
  const backend = renderer.backend as {
    gl?: WebGL2RenderingContext;
    device?: { adapterInfo?: AdapterInfo };
    adapter?: { info?: AdapterInfo };
  };
  const gl = backend.gl;
  const ext = gl?.getExtension('WEBGL_debug_renderer_info');
  // Three keeps the WebGPU device, not the adapter it requested.
  const info = backend.device?.adapterInfo ?? backend.adapter?.info;
  const name = gl && ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
    : [info?.architecture, info?.description].join(' ');
  const software = info?.isFallbackAdapter === true || /swiftshader|llvmpipe|softpipe|software rasterizer/i.test(name);
  softwareByRenderer.set(renderer, software);
  return software;
}

export function useSoftwareAtoms() {
  const renderer = useThree(state => state.gl);
  return isSoftwareRenderer(renderer);
}

function makeLayer(width: number, height: number) {
  const pixels = {
    width, height, rgba: new Uint8Array(width*height*4), depth: new Float32Array(width*height),
  };
  const color = new THREE.DataTexture(pixels.rgba, width, height);
  color.colorSpace = THREE.SRGBColorSpace;
  const z = new THREE.DataTexture(pixels.depth, width, height, THREE.RedFormat, THREE.FloatType);
  const material = new MeshBasicNodeMaterial();
  material.vertexNode = vec4(positionLocal.xy, 0, 1);
  material.colorNode = texture(color, uv());
  material.alphaTest = .5;
  material.depthNode = texture(z, uv()).r;
  return {
    pixels, color, z, material,
    dispose() { color.dispose(); z.dispose(); material.dispose(); },
  };
}

// On a software adapter, submitting millions of instanced quads can block
// the browser for minutes. Resolve their visibility before the draw. The
// result remains a depth-tested layer in Lupi's normal camera and canvas.
export function SoftwareAtoms({
  frame, scale = 1, hiddenAtomTypes, atomTypeScales, colorMode,
  uniformColor = '#1edce0', elementColorOverrides, atomColorSource, colormap = 'viridis',
}: AtomsOptimizedProps) {
  useLupiCommitFrames();
  const mesh = useRef<THREE.Mesh>(null);
  const width = useThree(s => Math.max(1, Math.floor(s.size.width*s.viewport.dpr)));
  const height = useThree(s => Math.max(1, Math.floor(s.size.height*s.viewport.dpr)));
  const layer = useMemo(() => makeLayer(width, height), [width,height]);
  useEffect(() => () => layer.dispose(), [layer]);
  const { slots, table } = useMemo(() => sphereSources(frame), [frame]);
  const styles = useMemo(() => sphereStyles(table, {
    scale, hiddenAtomTypes, atomTypeScales, colorMode, uniformColor, elementColorOverrides, atomColorSource, colormap,
  }), [table, scale, hiddenAtomTypes, atomTypeScales, colorMode, uniformColor, elementColorOverrides, atomColorSource, colormap]);
  const cached = useMemo(() => ({
    view: new THREE.Matrix4(), projection: new THREE.Matrix4(), current: new THREE.Matrix4(),
    layer, slots, styles, valid: false, report: false, visible: 0,
  }), [layer, slots, styles]);
  // Resolve against the camera actually drawing this plane. Navigation
  // bypasses the draw entirely, while a thumbnail may settle or crop the
  // camera after the uniform phase (including during a drag).
  const prepare = (camera: THREE.Camera) => {
    if (!mesh.current || !('near' in camera && typeof camera.near === 'number')
      || !('far' in camera && typeof camera.far === 'number')) return;
    camera.updateMatrixWorld();
    mesh.current.updateWorldMatrix(true, false);
    cached.current.multiplyMatrices(camera.matrixWorldInverse, mesh.current.matrixWorld);
    if (cached.valid && cached.view.equals(cached.current) && cached.projection.equals(camera.projectionMatrix)) return;
    cached.view.copy(cached.current);
    cached.projection.copy(camera.projectionMatrix);
    cached.visible = rasterSpheres(cached.layer.pixels, frame.positions, cached.slots, cached.styles,
      cached.view, cached.projection, camera.near, camera.far);
    layer.color.needsUpdate = true;
    layer.z.needsUpdate = true;
    cached.valid = true;
  };
  return (
    <mesh ref={mesh} frustumCulled={false} material={layer.material}
      onBeforeRender={(_renderer, _scene, camera) => prepare(camera)}
      userData={{ lupiSoftwareAtoms: frame.natoms }} onAfterRender={() => {
      if (cached.report || !cached.valid || !cached.visible) return;
      cached.report = true;
      window.dispatchEvent(new CustomEvent('lupi:viewer-paint', { detail: {
        atomCount: frame.natoms, representedCount: slots.length, backend: 'software',
      } }));
    }}>
      <planeGeometry args={[2,2]} />
    </mesh>
  );
}
