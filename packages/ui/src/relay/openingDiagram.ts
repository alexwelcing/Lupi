import { PerspectiveCamera, Spherical, Vector3 } from 'three';
import type { Trajectory } from '@atlas/core';
import { rasterSpheres, sphereSources, sphereStyles } from '@atlas/scene/sphereRaster';
import { useStore } from '../store';
import { hasFirstFrame, onFirstFrame } from './firstFrame';

// For a large local import, GL setup can take longer than decoding the
// whole file. Draw directly into 2D while the scene loads. The opening
// camera belongs to the same store as CameraManager, including user edits.
export function showOpeningDiagram(trajectory: Trajectory) {
  const state = useStore.getState();
  if (state.file?.trajectory !== trajectory || hasFirstFrame(trajectory)
    || state.colorMode === 'property') return;
  const frame = trajectory.frames[0];
  if (!frame) return;
  const { positions } = frame;
  const { table, slots } = sphereSources(frame);
  const styles = sphereStyles(table, {
    scale: state.atomScale, atomTypeScales: state.atomTypeScales, hiddenAtomTypes: state.hiddenAtomTypes,
    colorMode: state.colorMode, uniformColor: state.uniformAtomColor, elementColorOverrides: state.elementColorOverrides,
    atomColorSource: state.atomColorSource, colormap: state.colormap,
  });
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0;z-index:10000;background:#101817;color:#c8d9ce';
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return;
  canvas.dataset.lupiOpeningAtoms = String(slots.length);
  canvas.style.cssText = 'width:100%;height:100%;transform:scaleY(-1);touch-action:none;cursor:grab';
  canvas.setAttribute('aria-label', 'Opening molecule. Drag to rotate or scroll to zoom.');
  const label = document.createElement('div');
  label.setAttribute('role', 'status');
  label.style.cssText = 'position:absolute;bottom:5%;width:100%;text-align:center;pointer-events:none;font:500 13px system-ui';
  label.textContent = frame.natoms.toLocaleString() + ' atoms  ·  Drag to rotate  ·  Opening tools…';
  root.append(canvas, label);

  const target = new Vector3(...state.cameraTarget);
  const orbit = new Spherical().setFromVector3(new Vector3(...state.cameraPosition).sub(target));
  const distance = orbit.radius;
  const camera = new PerspectiveCamera(state.cameraFov, 1, .01, Math.max(1000, distance*10));
  let image: ImageData;
  let depth: Float32Array;
  function draw() {
    const width = Math.max(1, window.innerWidth), height = Math.max(1, window.innerHeight);
    if (!image || width !== image.width || height !== image.height) {
      canvas.width = width;
      canvas.height = height;
      image = new ImageData(width, height);
      depth = new Float32Array(width*height);
      camera.aspect = width/height;
      camera.updateProjectionMatrix();
    }
    camera.position.setFromSpherical(orbit).add(target);
    camera.lookAt(target);
    camera.updateMatrixWorld();
    const visible = rasterSpheres({ width, height, rgba: new Uint8Array(image.data.buffer), depth },
      positions, slots, styles, camera.matrixWorldInverse, camera.projectionMatrix, camera.near, camera.far);
    context!.putImageData(image, 0, 0);
    return visible;
  }
  if (!draw()) return;
  let raf = 0;
  function update() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      draw();
      state.setCameraState(camera.position.toArray(), state.cameraTarget);
    });
  }
  let x = 0, y = 0;
  canvas.onpointerdown = e => {
    canvas.setPointerCapture(e.pointerId);
    x = e.clientX;
    y = e.clientY;
  };
  canvas.onpointermove = e => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    orbit.theta -= (e.clientX - x)*.008;
    orbit.phi -= (e.clientY - y)*.008;
    orbit.makeSafe();
    x = e.clientX;
    y = e.clientY;
    update();
  };
  canvas.onwheel = e => {
    e.preventDefault();
    const factor = Math.exp(Math.max(-.3, Math.min(.3, e.deltaY*.001)));
    orbit.radius = Math.max(distance*.1, Math.min(distance*5, orbit.radius*factor));
    update();
  };
  window.addEventListener('resize', update);
  function dispose() {
    stopFile();
    stopFrame();
    window.removeEventListener('resize', update);
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    root.remove();
  }
  const stopFile = useStore.subscribe(s => s.file?.trajectory, dispose);
  const stopFrame = onFirstFrame(key => {
    if (key !== trajectory) return;
    root.style.pointerEvents = 'none';
    root.style.transition = 'opacity 120ms';
    root.style.opacity = '0';
    clearTimeout(timer);
    timer = window.setTimeout(dispose, 140);
  });
  // Never cover the viewer's error notice if the graphics backend fails.
  let timer = window.setTimeout(dispose, 8000);
  document.body.append(root);
  window.dispatchEvent(new CustomEvent('lupi:diagram-ready', {
    detail: { atomCount: frame.natoms, representedCount: slots.length },
  }));
}
