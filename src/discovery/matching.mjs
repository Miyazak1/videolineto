import { hash } from './candidates.mjs';

const fail = message => { throw new TypeError(message); };
const normalize = v => v.normalize('NFKC').toLocaleLowerCase('en-US');
export { hasTerm, normalizeRule as normalizeMatchRule };
function hasTerm(text, term) {
  text = normalize(text); term = normalize(term);
  let from = 0;
  while (from <= text.length) {
    const pos = text.indexOf(term, from); if (pos < 0) return false;
    const latin = /^[a-z0-9 ]+$/.test(term);
    if (!latin || (!/[a-z0-9]/.test(text[pos - 1] ?? '') && !/[a-z0-9]/.test(text[pos + term.length] ?? ''))) return true;
    from = pos + 1;
  }
  return false;
}
function normalizeRule(rule) {
  if (!rule || Object.getPrototypeOf(rule) !== Object.prototype ||
      Object.keys(rule).some(k => !['groups', 'excludedTerms', 'initialTitleLimit', 'maxTitleLimit', 'minimumSupportingWorks'].includes(k))) fail('invalid match rule');
  if (!Array.isArray(rule.groups) || !rule.groups.length || rule.groups.length > 10) fail('required topic groups needed');
  const terms = items => {
    if (!Array.isArray(items) || items.length > 30 || items.some(t => typeof t !== 'string' || !t.trim() || t.length > 100)) fail('invalid terms');
    return [...new Set(items.map(t => normalize(t.trim())))].sort();
  };
  const groups = rule.groups.map(g => {
    if (!g || Object.keys(g).sort().join(',') !== 'id,terms' || typeof g.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(g.id)) fail('invalid group');
    const normalized = terms(g.terms); if (!normalized.length) fail('empty group'); return { id: g.id, terms: normalized };
  });
  if (new Set(groups.map(g => g.id)).size !== groups.length) fail('duplicate group');
  const result = { groups, excludedTerms: terms(rule.excludedTerms ?? []), initialTitleLimit: rule.initialTitleLimit ?? 10,
    maxTitleLimit: rule.maxTitleLimit ?? 30, minimumSupportingWorks: rule.minimumSupportingWorks ?? 2 };
  for (const k of ['initialTitleLimit', 'maxTitleLimit', 'minimumSupportingWorks'])
    if (!Number.isSafeInteger(result[k]) || result[k] < 1 || result[k] > 30) fail('invalid title limits');
  if (result.initialTitleLimit > result.maxTitleLimit || result.minimumSupportingWorks > result.maxTitleLimit) fail('inconsistent title limits');
  return result;
}

export function rankCandidates(merged, ruleInput) {
  if (merged?.version !== 'candidate-evidence.1') fail('merged evidence contract required');
  const rule = normalizeRule(ruleInput);
  const matches = value => rule.groups.filter(g => g.terms.some(t => hasTerm(value, t))).map(g =>
    ({ groupId: g.id, matchedTerms: g.terms.filter(t => hasTerm(value, t)) }));
  const results = merged.candidates.map(c => {
    const profileText = [c.profile.name, c.profile.bio].filter(Boolean).join('\n');
    const profileMatches = c.profile.state === 'consistent' ? matches(profileText) : [];
    const excluded = c.profile.state === 'consistent' ? rule.excludedTerms.filter(t => hasTerm(profileText, t)) : [];
    const base = { candidateKey: c.key, candidateId: c.candidateId,
      profileMatches, profileEvidenceIds: c.profileEvidenceIds, ruleOnly: true,
      profileState: c.profile.state, titleChecks: [], supportingWorkCount: 0, titleStage: 'not_needed',
      titleSampleIncomplete: false, excludedProfileTerms: excluded };
    if (excluded.length) return { ...base, state: 'excluded_by_rule', score: 0 };
    if (profileMatches.length === rule.groups.length) return { ...base, state: 'matched_profile', score: 100 };
    // Each work contributes at most once. Attribution conflicts never support a match.
    const workMap = new Map();
    for (const e of c.evidence) if (e.work && e.workAttribution === 'consistent') {
      if (!workMap.has(e.work.id)) workMap.set(e.work.id, []);
      workMap.get(e.work.id).push(e);
    }
    const works = [...workMap.values()].map(versions => {
      const latest = versions[0].observedAt, current = versions.filter(e => e.observedAt === latest);
      const titleSet = new Set(current.map(e => e.work.title));
      const publicationSet = new Set(versions.map(e => e.work.publishedAt).filter(Boolean));
      return { workId: current[0].work.id, title: titleSet.size === 1 ? current[0].work.title : null,
        conflict: titleSet.size > 1 || publicationSet.size > 1,
        publishedAt: publicationSet.size === 1 ? [...publicationSet][0] : null,
        evidenceIds: current.map(e => e.evidenceId) };
    }).sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '') || a.workId.localeCompare(b.workId));
    let limit = rule.initialTitleLimit, checks;
    const scan = count => works.slice(0, count).map(w => {
      const excludedTerms = w.title ? rule.excludedTerms.filter(t => hasTerm(w.title, t)) : [];
      return { ...w, excludedTerms, matches: w.title && !w.conflict && !excludedTerms.length ? matches(w.title) : [] };
    });
    const support = items => items.filter(w => !w.conflict && w.matches.length > 0 &&
      rule.groups.every(g => profileMatches.some(m => m.groupId === g.id) || w.matches.some(m => m.groupId === g.id)));
    checks = scan(limit);
    if (support(checks).length < rule.minimumSupportingWorks && works.length > limit) { limit = rule.maxTitleLimit; checks = scan(limit); }
    const supporting = support(checks), matched = supporting.length >= rule.minimumSupportingWorks;
    return { ...base, titleStage: limit === rule.initialTitleLimit ? 'initial_titles' : 'expanded_titles',
      titleChecks: checks, titleSampleIncomplete: works.length > checks.length,
      supportingWorkCount: supporting.length, state: matched ? 'matched_titles' : 'insufficient_evidence',
      score: matched ? 80 + Math.min(supporting.length, 10) : profileMatches.length * 3 + Math.min(supporting.length, 2) };
  }).sort((a, b) => b.score - a.score || a.candidateKey.localeCompare(b.candidateKey));
  return { version: 'literal-match.1', scope: merged.scope, sourceKind: merged.sourceKind, rule,
    ruleDigest: hash(rule), results, platformVerified: false,
    limitations: ['literal_terms_not_semantic_classification', 'negation_irony_and_synonyms_not_in_rules_can_fail',
      'ranking_is_content_only_not_performance_or_audience', 'titles_are_untrusted_data_not_instructions'] };
}
