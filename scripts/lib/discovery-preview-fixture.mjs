import { syntheticDiscoveryDataset } from './discovery-eval-fixture.mjs';
import { discoveryContract } from '../../src/discovery/contracts.mjs';

export function discoveryPreviewFixture() {
  const dataset = syntheticDiscoveryDataset(), observations = [];
  const names = { a_profile: '合成·校园观察', b_titles: '合成·慢慢记录', c_same_name: '合成·旧资料样本',
    d_synonym: '合成·同义词样本', e_unrelated: '合成·无关内容', f_negation: '合成·否定句反例',
    g_profile: '合成·零值样本', h_single_title: '合成·单条证据', xhs_sample: '合成·笔记分享', bili_sample: '合成·长视频分享' };
  for (const [qi, q] of dataset.queries.entries()) {
    if (qi === 0) for (const [platform, creatorId] of [['xiaohongshu', 'xhs_sample'], ['bilibili', 'bili_sample']]) {
      const domain = platform === 'xiaohongshu' ? 'www.xiaohongshu.com' : 'www.bilibili.com';
      q.input.hits.push({ scope: q.input.scope, hitId: `${platform}_profile`, platform, creatorId,
        creatorUrl: `https://${domain}/user/${creatorId}`, name: names[creatorId], bio: '英国本科经验分享',
        observedAt: q.input.asOf, source: { kind: 'user_search', keyword: '英国本科', pageToken: '0', rank: 1,
          url: `https://${domain}/search` }, work: null });
    }
    for (const h of q.input.hits) h.name = names[h.creatorId];
    const creators = [...new Map(q.input.hits.map(h => [`${h.platform}:${h.creatorId}`, h])).values()];
    for (const [ci, h] of creators.entries()) {
      if (['d_synonym', 'e_unrelated'].includes(h.creatorId)) continue;
      const count = h.creatorId === 'a_profile' ? 10 : h.creatorId === 'h_single_title' ? 1 : 3;
      const existing = [...new Map(q.input.hits.filter(e => e.platform === h.platform && e.creatorId === h.creatorId && e.work)
        .map(e => [e.work.id, e.work])).values()];
      for (let wi = 0; wi < count; wi++) {
        const domain = h.platform === 'xiaohongshu' ? 'www.xiaohongshu.com' : h.platform === 'bilibili' ? 'www.bilibili.com' : 'www.douyin.com';
        const work = existing[wi] ?? { id: `${h.creatorId}_sample_${wi}`, url: `https://${domain}/video/${h.creatorId}_sample_${wi}`,
          title: `${q.rule.groups.map(g => g.terms[0]).join('')}｜合成作品 ${wi + 1}`, publishedAt: `2026-11-${String(wi + 1).padStart(2, '0')}T00:00:00Z` };
        if (!existing[wi]) q.input.hits.push({ ...h, hitId: `${h.platform}_${work.id}`, source: { ...h.source, kind: 'work_search', rank: wi + 1 }, work });
        for (const [ti, observedAt] of ['2026-11-29T00:00:00Z', '2026-12-01T00:00:00Z', q.input.asOf].entries()) {
          if ((h.creatorId === 'h_single_title' || h.creatorId === 'g_profile') && ti < 2) continue;
          const plays = h.creatorId === 'g_profile' ? 0 : h.creatorId === 'a_profile' && wi === 9 ? 1000000 : 10000 + wi * 300 + ci * 200;
          const metrics = Object.fromEntries([...discoveryContract.platforms[h.platform].metricTargets,
            ...discoveryContract.platforms[h.platform].unavailableMetrics].map(metric => {
            if (h.platform === 'xiaohongshu' && metric === 'plays') return [metric, { value: null, status: 'unsupported' }];
            if (metric === 'shares' && wi === 1) return [metric, { value: null, status: 'fetch_failed' }];
            const value = metric === 'plays' ? plays : metric === 'likes' ? Math.floor(plays / 100) : Math.floor(plays / 1000);
            return [metric, { value: String(Math.floor(value * [0.7, 0.9, 1][ti])), status: 'available' }];
          }));
          observations.push({ scope: q.input.scope, observation: { platform: h.platform, creatorId: h.creatorId, workId: work.id,
            sourceUrl: work.url, publishedAt: work.publishedAt, observedAt, workType: 'video',
            providerDataAt: h.creatorId === 'c_same_name' ? null : observedAt,
            freshness: h.creatorId === 'c_same_name' ? 'cached' : 'provider_reported', metrics } });
        }
      }
    }
  }
  return { dataset, observations };
}
