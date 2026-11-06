import { extractReferences } from '../../shared/citations.js';

function normalizeDoi(value) {
  let doi=value.toLowerCase().replace(/[.,;:]+$/,'');
  while(doi.endsWith(')') && (doi.match(/\)/g)||[]).length>(doi.match(/\(/g)||[]).length) doi=doi.slice(0,-1);
  return doi.replace(/[.,;:]+$/,'');
}

// Only numbered bibliography entries with one distinct DOI are unambiguous.
export function referenceDois(text) {
  const result = new Set();
  for (const ref of extractReferences(text)) {
    const values = [...ref.text.matchAll(/\b10\.\d{4,9}\/[a-z0-9._;()/:+-]+/gi)].map(m=>normalizeDoi(m[0]));
    const unique = [...new Set(values)];
    if (unique.length === 1) result.add(unique[0]);
  }
  return [...result];
}
