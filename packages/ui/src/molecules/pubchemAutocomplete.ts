const AUTOCOMPLETE = 'https://pubchem.ncbi.nlm.nih.gov/rest/autocomplete/compound';
const autocompleteCache = new Map<string, Promise<string[]>>();

/** Compound names starting with `prefix` (case-insensitive), cached per prefix. */
export function pubchemAutocomplete(prefix: string, limit = 8): Promise<string[]> {
  const key = prefix.trim().toLowerCase();
  if (key.length < 2 || typeof fetch !== 'function') return Promise.resolve([]);
  const cacheKey = `${key}|${limit}`;
  const cached = autocompleteCache.get(cacheKey);
  if (cached) return cached;
  const request = fetch(`${AUTOCOMPLETE}/${encodeURIComponent(key)}/json?limit=${limit}`)
    .then(async (response) => {
      if (!response.ok) return [] as string[];
      const json = (await response.json()) as { dictionary_terms?: { compound?: unknown } };
      const terms = json?.dictionary_terms?.compound;
      return Array.isArray(terms) ? terms.filter((t): t is string => typeof t === 'string') : [];
    })
    .catch(() => [] as string[]);
  autocompleteCache.set(cacheKey, request);
  return request;
}
