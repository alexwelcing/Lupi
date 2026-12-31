/**
 * Fiber v10 looks up JSX names dynamically in its support module. Passing
 * the entire three/webgpu namespace keeps even unused audio, animation and
 * geometry classes in the viewer. Keep this list in sync with new intrinsic
 * tags. Ordinary imports and <primitive object={...}> need no registration.
 */
export {
  // Canvas, renderer targets, portals and occlusion
  WebGPURenderer, CanvasTarget, RenderTarget, CubeRenderTarget,
  Node, NodeUpdateType, MeshBasicNodeMaterial, Uniform,
  Vector2, Vector3, Frustum, Raycaster, Color, Scene, Group,
  PerspectiveCamera, OrthographicCamera, ACESFilmicToneMapping,
  BasicShadowMap, PCFShadowMap, VSMShadowMap,
  TextureLoader, CubeTextureLoader, CubeReflectionMapping, EquirectangularReflectionMapping,
  SRGBColorSpace, RGBAFormat, HalfFloatType, UnsignedByteType,

  // Intrinsics used by the viewer, scale scenes and Drei
  AmbientLight, DirectionalLight, HemisphereLight, CubeCamera,
  Mesh, InstancedMesh, MeshBasicMaterial, Sprite, Line, LineSegments, LineBasicMaterial,
  InstancedBufferAttribute, BufferGeometry, BoxGeometry, CylinderGeometry,
  PlaneGeometry, RingGeometry, SphereGeometry,
} from 'three/webgpu';
