import { SpatialHash3D } from './SpatialHash';

// One request per worker. The host terminates it on a frame switch or after
// delivery, releasing the position copy and scratch storage immediately.
self.onmessage = ({ data }: MessageEvent<Float32Array>) => {
  const hash = new SpatialHash3D();
  hash.build(data, data.length / 3);
  const grid = hash.exportGrid();
  self.postMessage(grid, { transfer: [grid.starts.buffer, grid.items.buffer] });
};
