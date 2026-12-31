declare const __LUPI_DIRECT_INDEX__: string;

/** Vite supplies one content hash and the eligible IDs, no gallery catalog. */
export function directModelUrl(id: string | null | undefined): string | null {
  if (!id || typeof __LUPI_DIRECT_INDEX__ === 'undefined') return null;
  const [hash, ...ids] = __LUPI_DIRECT_INDEX__.split(' ');
  return ids.includes(id) ? `/direct/${id}-${hash}.json` : null;
}
