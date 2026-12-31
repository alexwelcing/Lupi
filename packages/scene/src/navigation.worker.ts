import { navigationLevels, type NavigationInput } from './navigationCells';

self.onmessage = ({ data }: MessageEvent<NavigationInput>) => {
  // Resolution can change between gestures without rescanning the source.
  const levels = navigationLevels(data);
  self.postMessage(levels, { transfer: levels.flatMap(level => [level.sites.buffer, level.counts.buffer, level.normals.buffer]) });
};
