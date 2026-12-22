export const normalizeDouyinEvidenceText = text => text.normalize('NFKC').replace(/^第\d+集\s*[|｜]\s*/, '').replace(/\s/g, '');

// Candidates must be collected from the real description DOM with image alt
// text restored. Do not remove emoji, punctuation, negation, or arbitrary text.
export function selectCompleteDouyinDescription(candidates, expected, { collapseControlVisible = false } = {}) {
  if (!Array.isArray(candidates) || candidates.length > 50 || typeof expected !== 'string' || !expected.trim() || expected.length > 10000)
    throw new TypeError('bounded description candidates and full expected text required');
  for (const candidate of candidates) {
    if (!candidate || typeof candidate.text !== 'string' || candidate.text.length > 10000) continue;
    let text = candidate.text;
    if (collapseControlVisible && !expected.trim().endsWith('收起') && text.trim().endsWith('收起')) text = text.trim().slice(0,-2).trim();
    if (normalizeDouyinEvidenceText(text) === normalizeDouyinEvidenceText(expected)) return { ...candidate, text,
      removedObservedCollapseControl: candidate.text !== text };
  }
  return null;
}
