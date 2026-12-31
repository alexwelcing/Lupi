import { describe, expect, it } from 'vitest';
import { OrthographicCamera, PerspectiveCamera, Vector3, type Camera } from 'three';
import { formatScaleBarLabel, scaleAtTarget } from './ScaleBar';

describe('formatScaleBarLabel', () => {
  it('uses physical units only for frames that declare angstrom distances', () => {
    expect(formatScaleBarLabel(5, true)).toBe('5 \u00c5');
    expect(formatScaleBarLabel(1000, true)).toBe('100.0 nm');
  });

  it('labels unproven coordinates as source units without metric conversion', () => {
    expect(formatScaleBarLabel(5, false)).toBe('5 source units');
    expect(formatScaleBarLabel(1000, false)).toBe('1000 source units');
  });
});

// Independently project a segment of the reported length along screen right.
function checkProjection(camera: Camera, target: Vector3, width: number, height: number) {
  camera.updateMatrixWorld();
  const reading = scaleAtTarget(camera, target, width, height)!;
  const end = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion)
    .multiplyScalar(reading.length).add(target);
  const pixels = (end.project(camera).x - target.clone().project(camera).x) * width/2;
  expect(reading.pixels).toBeCloseTo(pixels, 2);
  expect(reading.pixels).toBeLessThanOrEqual(Math.min(width * 0.24, 160) + 0.005);
  return reading;
}

describe('scale at the camera target plane', () => {
  it('tracks a large scene through orbit, dolly, projection inset and resize', () => {
    const target = new Vector3(280, 280, 280);
    const camera = new PerspectiveCamera(50, 1200/720, 0.1, 10_000);
    camera.position.set(280, 280, 1200);
    camera.lookAt(target);
    const wide = checkProjection(camera, target, 1200, 720);
    expect(wide.length).toBe(100);
    expect(wide.pixels).toBeLessThan(90);
    camera.position.set(400, 280, 440);
    camera.lookAt(target);
    camera.fov = 34;
    camera.zoom = 1.25;
    camera.updateProjectionMatrix();
    const close = checkProjection(camera, target, 1200, 720);
    expect(close.length).toBeLessThan(wide.length);
    camera.setViewOffset(1200, 720, 20, 40, 1500, 900);
    checkProjection(camera, target, 1200, 720);
    camera.clearViewOffset();
    camera.aspect = 375/812;
    camera.updateProjectionMatrix();
    checkProjection(camera, target, 375, 812);
  });

  it('uses optical depth for off-axis targets and supports sub-ångström views', () => {
    const camera = new PerspectiveCamera(55, 1, 0.001, 1_000);
    camera.position.z = 0.5;
    const onAxis = checkProjection(camera, new Vector3(), 720, 720);
    const offAxis = checkProjection(camera, new Vector3(0.12, -0.18, 0), 720, 720);
    expect(offAxis).toEqual(onAxis);
    expect(onAxis.length).toBeLessThan(1);
    expect(scaleAtTarget(camera, new Vector3(0, 0, 1), 720, 720)).toBeNull();
    expect(scaleAtTarget(camera, new Vector3(), 720, 0)).toBeNull();
  });

  it('keeps orthographic scale independent of camera depth and follows zoom', () => {
    const camera = new OrthographicCamera(-10, 10, 5, -5, 0.1, 10_000);
    const target = new Vector3();
    camera.position.z = 80;
    const near = checkProjection(camera, target, 800, 400);
    camera.position.z = 800;
    expect(checkProjection(camera, target, 800, 400)).toEqual(near);
    camera.zoom = 4;
    camera.updateProjectionMatrix();
    expect(checkProjection(camera, target, 800, 400).length).toBeLessThan(near.length);
  });
});
