/** Shared by image, video and model export when a requested layer is unavailable. */
export class ModelExportLayerIncompleteError extends Error {
  readonly code = 'ARTIFACT_LAYER_INCOMPLETE';
  readonly details: Readonly<Record<string, string | number | boolean>>;

  constructor(message: string, details: Readonly<Record<string, string | number | boolean>>) {
    super(message);
    this.name = 'ModelExportLayerIncompleteError';
    this.details = details;
  }
}
