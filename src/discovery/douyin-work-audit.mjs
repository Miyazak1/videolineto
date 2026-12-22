import { hash } from './candidates.mjs';
const metricNames = ['likes', 'comments', 'favorites', 'shares'];
export function parseDouyinVisibleCount(text) {
  if (typeof text !== 'string' || !text.trim()) return { state: 'missing', value: null };
  const value = text.trim();
  if (/^(?:0|[1-9][0-9]*|[1-9][0-9]{0,2}(?:,[0-9]{3})+)$/.test(value)) {
    const exact = value.replaceAll(',', '');
    if (BigInt(exact) <= 9223372036854775807n) return { state: 'exact', value: exact };
  }
  if (/^[0-9]+(?:\.[0-9]+)?\s*(?:万|亿|千|[wWkKmM])\+?$/.test(value)) return { state: 'abbreviated', value: null };
  return { state: 'not_numeric', value: null };
}

export function compareDouyinWorkMetrics(row) {
  const response = row.response;
  const normalize = value => typeof value === 'string' ? value.normalize('NFKC').replace(/^第\d+集\s*[|｜]\s*/, '').replace(/\s/g, '') : null;
  const identityVerified = Boolean(row.finalUrlMatches && response?.workId === row.workId && response?.creatorId === row.creatorId &&
    response?.provenance === 'ordinary_browser_response' && row.visibleTitle &&
    normalize(row.visibleTitle) === normalize(response.title));
  return { workId: row.workId, creatorId: row.creatorId, sourceUrl: row.sourceUrl, observedAt: row.finishedAt ?? row.startedAt,
    title: response?.title ?? row.baseline?.title ?? null, workType: response?.workType ?? 'unknown', identityVerified,
    metrics: Object.fromEntries(metricNames.map(metric => {
      const text = row.visible?.[metric] ?? null, parsed = parseDouyinVisibleCount(text), counter = response?.metrics?.[metric]?.value ?? null;
      const state = !identityVerified ? 'identity_unverified' : parsed.state === 'exact' ?
        counter === null ? 'response_missing' : counter === parsed.value ? 'exact_match' : 'mismatch' :
        parsed.state === 'abbreviated' ? 'abbreviated_not_exact' : parsed.state === 'missing' ? 'display_missing' : 'display_not_numeric';
      return [metric, { state, visibleText: text, visibleValue: parsed.value, responseValue: counter,
        baselineValue: row.baseline?.metrics?.[metric]?.value ?? null,
        verifiedValue: state === 'exact_match' ? parsed.value : null }];
    })), plays: { state: 'not_provided', verifiedValue: null } };
}

export function assessDouyinCoverage(author, { asOf, windowDays = 90, minimumVideos = 10, knownWorks = null } = {}) {
  if (!Number.isFinite(Date.parse(asOf)) || !Number.isSafeInteger(windowDays) || windowDays < 1 ||
    !Number.isSafeInteger(minimumVideos) || minimumVideos < 1) throw new TypeError('explicit coverage limits required');
  const gaps = [], pages = new Map(), chain = [], items = [], seen = new Map();
  for (const page of author.pages) {
    if (page.requestCursor === null) { gaps.push('request_cursor_unknown'); continue; }
    if (pages.has(page.requestCursor)) {
      const signature = p => hash({ nextCursor: p.nextCursor, hasMore: p.hasMore, items: p.items.map(w =>
        ({ id: w.workId, date: w.publishedAt, type: w.rawWorkType, pin: w.pinFields })) });
      if (signature(pages.get(page.requestCursor)) !== signature(page)) gaps.push('same_cursor_conflicting_pages');
    } else pages.set(page.requestCursor, page);
  }
  let cursor = '0', terminal = false;
  while (pages.has(cursor) && chain.length < 20) {
    if (chain.some(p => p.requestCursor === cursor)) { gaps.push('cursor_cycle'); break; }
    const page = pages.get(cursor); chain.push(page);
    if (page.statusCode !== 0) gaps.push('page_status_not_success');
    for (const work of page.items) {
      if (work.creatorId !== author.creatorId) { gaps.push('foreign_author_work'); continue; }
      if (seen.has(work.workId)) {
        if (hash({ date: seen.get(work.workId).publishedAt, pin: seen.get(work.workId).pinFields }) !==
            hash({ date: work.publishedAt, pin: work.pinFields })) gaps.push('duplicate_work_conflict');
        else if (![1, true].includes(work.pinFields?.is_top)) gaps.push('non_pinned_duplicate_across_pages');
        continue;
      }
      seen.set(work.workId, work); items.push(work);
    }
    if (page.hasMore === false) { terminal = true; break; }
    if (page.hasMore !== true || page.nextCursor === null) { gaps.push('continuation_unknown'); break; }
    cursor = page.nextCursor;
  }
  if (!chain.length) gaps.push('first_page_not_observed');
  const domPinned = new Set(author.domSnapshots.flatMap(s => s.cards.filter(c => c.pinnedLabelVisible).map(c => c.url.split('/').at(-1))));
  const pinState = work => [1, true].includes(work.pinFields?.is_top) ? 'pinned' : [0, false].includes(work.pinFields?.is_top) ? 'normal' : 'unknown';
  if (items.some(w => pinState(w) === 'unknown')) gaps.push('pinned_status_unknown');
  if (items.some(w => domPinned.has(w.workId) && pinState(w) !== 'pinned')) gaps.push('dom_response_pin_conflict');
  const normal = items.filter(w => pinState(w) === 'normal');
  const now = Date.parse(asOf), cutoff = now - windowDays * 86400000;
  if (normal.some(w => !Number.isFinite(Date.parse(w.publishedAt)) || Date.parse(w.publishedAt) > now)) gaps.push('publication_time_invalid');
  if (normal.some((w, i) => i > 0 && Date.parse(w.publishedAt) > Date.parse(normal[i-1].publishedAt))) gaps.push('non_pinned_order_not_chronological');
  const crossedWindow = normal.some(w => Date.parse(w.publishedAt) < cutoff);
  if (!terminal && !crossedWindow) gaps.push('recent_window_end_not_reached');
  if (author.issues.length) gaps.push('capture_issues_require_review');
  if (author.access !== 'no_explicit_access_prompt') gaps.push('access_not_verified');
  const recent = items.filter(w => Date.parse(w.publishedAt) >= cutoff && Date.parse(w.publishedAt) <= now);
  const videos = recent.filter(w => w.rawWorkType === 0);
  const known = knownWorks ?? (author.works ?? []).map(w => w.response ?? w.baseline).filter(Boolean);
  const missingKnownRecentWorks = [...new Set(known.filter(w => w.creatorId === author.creatorId &&
    Date.parse(w.publishedAt) >= cutoff && Date.parse(w.publishedAt) <= now && !seen.has(w.workId)).map(w => w.workId))];
  if (missingKnownRecentWorks.length) gaps.push('known_recent_work_missing_from_profile');
  if (known.some(w => seen.has(w.workId) && w.publishedAt !== seen.get(w.workId).publishedAt &&
      Date.parse(w.publishedAt) !== Date.parse(seen.get(w.workId).publishedAt))) gaps.push('known_work_publication_conflict');
  if (videos.length < minimumVideos) gaps.push('recent_video_count_below_target');
  const uniqueGaps = [...new Set(gaps)];
  return { creatorId: author.creatorId, asOf, windowDays, observedPages: author.pages.length, linkedPages: chain.length,
    cursorChain: chain.map(p => ({ requestCursor: p.requestCursor, nextCursor: p.nextCursor, hasMore: p.hasMore, works: p.items.length })),
    reachedPublicListEnd: terminal, crossedWindow, uniqueWorks: items.length, recentWorks: recent.length, recentVideos: videos.length,
    pinnedWorks: items.filter(w => pinState(w) === 'pinned').map(w => w.workId),
    unknownOrOtherTypes: [...new Set(items.filter(w => w.rawWorkType !== 0).map(w => w.rawWorkType))],
    nonVideoTypeCount: items.filter(w => w.rawWorkType !== 0).length,
    state: uniqueGaps.length ? 'coverage_needs_review' : 'observed_public_profile_window_covered', gaps: uniqueGaps,
    windowCoverageProven: uniqueGaps.every(g => g === 'recent_video_count_below_target'), sampleMeetsTarget: videos.length >= minimumVideos,
    missingKnownRecentWorks,
    recentVideoWorkIds: videos.sort((a,b) => b.publishedAt.localeCompare(a.publishedAt)).map(w => w.workId),
    boundary: 'public_profile_at_observation_time_not_private_deleted_or_platform_exhaustive_history',
    executionAllowed: false, shortlistConfirmed: false };
}
