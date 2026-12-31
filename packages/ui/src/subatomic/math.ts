// The inspector draws on a 2D canvas. Import only the math modules so a direct
// molecule link can open it without downloading the Three renderer bundle.
/* eslint-disable no-restricted-imports -- Isolate these four math-only paths here. */
export { Euler } from 'three/src/math/Euler.js';
export { Matrix4 } from 'three/src/math/Matrix4.js';
export { Quaternion } from 'three/src/math/Quaternion.js';
export { Vector3 } from 'three/src/math/Vector3.js';
/* eslint-enable no-restricted-imports */
