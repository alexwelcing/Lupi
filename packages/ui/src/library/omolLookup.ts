import { getAtomicNumberBySymbol } from '@atlas/core';
import { omolRecordId } from '@atlas/core/omol25';
import { omolIndexFormula } from '../landing/omolPicks';

/** Only interpret an unambiguous, case-sensitive sequence of element counts.
 * A subscript digit is a count. A superscript charge must never become one. */
export function exactOmolTerm(input: string): string | null {
  const id = omolRecordId(input);
  if (id) return id;
  const term = input.trim().replace(/[₀-₉]/g, (digit) => String(digit.charCodeAt(0) - 0x2080));
  if (term.length > 64 || !/^(?:[A-Z][a-z]?(?:[1-9]\d{0,3})?)+$/.test(term)) return null;
  for (const symbol of term.match(/[A-Z][a-z]?/g) ?? []) {
    if (!getAtomicNumberBySymbol(symbol)) return null;
  }
  return omolIndexFormula(term);
}

export function searchTerms(input: string) {
  if (!input) return {};
  const term = exactOmolTerm(input);
  return term && !omolRecordId(term) ? { formula: term } : { query: term ?? input };
}
