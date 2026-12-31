export const DEFAULT_CAMERA_FIT_PADDING = 1.12;

const MIN_CONTENT_RADIUS = 1e-3;
/** Perspective fit shared by the lightweight canvas and the full viewer. */
export function fitSphere(radius: number, verticalFovDegrees: number, aspect: number, padding = DEFAULT_CAMERA_FIT_PADDING) {
  const safePadding =
    Number.isFinite(padding) && padding > 0
      ? padding
      : DEFAULT_CAMERA_FIT_PADDING;
  const contentRadius =
    Math.max(MIN_CONTENT_RADIUS, radius) * safePadding;

  const safeFov = Number.isFinite(verticalFovDegrees)
    ? Math.min(179, Math.max(1, verticalFovDegrees))
    : 50;
  const viewportAspect =
    Number.isFinite(aspect) && aspect > 0
      ? aspect
      : 1;
  const verticalHalfFovRadians = (safeFov * Math.PI) / 360;
  const horizontalHalfFovRadians = Math.atan(
    Math.tan(verticalHalfFovRadians) * viewportAspect,
  );
  const limitingHalfFov = Math.min(
    verticalHalfFovRadians,
    horizontalHalfFovRadians,
  );

  // For a sphere centered on the view axis, asin(radius / distance) is the
  // exact tangent angle. Using tan here would clip the sphere's near edge.
  const distance = contentRadius / Math.sin(limitingHalfFov);
  return { distance, contentRadius, horizontalHalfFovRadians, verticalHalfFovRadians };
}
