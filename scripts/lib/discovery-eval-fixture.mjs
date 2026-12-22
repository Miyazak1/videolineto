// Deliberately includes false positives/negatives. These are authored synthetic labels,
// never a human assessment of real creators or an independent search benchmark.
export function syntheticDiscoveryDataset() {
  const projectId = 'synthetic_project', runId = 'synthetic_run', asOf = '2026-12-02T00:00:00Z';
  const themes = [
    { queryId: 'undergraduate', a: '英国', b: '本科', synonym: '英伦大学申请', unrelated: '游戏直播' },
    { queryId: 'storage', a: '桌面', b: '收纳', synonym: '书桌整理技巧', unrelated: '烹饪教程' },
    { queryId: 'fitness', a: '居家', b: '健身', synonym: '在家力量训练', unrelated: '汽车测评' },
  ];
  const queries = themes.map(theme => {
    const scope = { projectId, runId, queryId: theme.queryId };
    const hit = (creatorId, suffix, bio, title = null) => ({ scope, hitId: `${creatorId}_${suffix}`, platform: 'douyin',
      creatorId, creatorUrl: `https://www.douyin.com/user/${creatorId}`, name: '合成同名作者', bio, observedAt: asOf,
      source: { kind: title === null ? 'user_search' : 'work_search', keyword: `${theme.a}${theme.b}`,
        pageToken: suffix, rank: 1, url: `https://www.douyin.com/search/${encodeURIComponent(theme.a + theme.b)}` },
      work: title === null ? null : { id: `${creatorId}_work_${suffix}`, title,
        url: `https://www.douyin.com/video/${creatorId}_work_${suffix}`, publishedAt: '2026-11-01T00:00:00Z' } });
    const hits = [
      hit('a_profile', 'first', `${theme.a}${theme.b}经验分享`),
      hit('a_profile', 'second_page', `${theme.a}${theme.b}经验分享`),
      hit('b_titles', 'one', null, `${theme.a}${theme.b}入门`),
      hit('b_titles', 'two', null, `${theme.a}${theme.b}常见问题`),
      hit('c_same_name', 'first', `${theme.a}${theme.b}资料整理`),
      hit('d_synonym', 'first', theme.synonym),
      hit('e_unrelated', 'first', theme.unrelated),
      hit('f_negation', 'first', `不做${theme.a}${theme.b}，只分享${theme.unrelated}`),
      hit('g_profile', 'first', `${theme.a}${theme.b}日常`),
      hit('h_single_title', 'first', null, `${theme.a}${theme.b}记录`),
    ];
    const judgments = [
      ['a_profile', 1], ['b_titles', 1], ['c_same_name', 1], ['d_synonym', 1],
      ['e_unrelated', 0], ['f_negation', 0], ['g_profile', 1], ['h_single_title', 1],
    ].map(([key, relevant]) => ({ key: `douyin:${key}`, relevant }));
    return { input: { scope, sourceKind: 'synthetic', asOf, hits }, k: 5,
      rule: { groups: [{ id: 'context', terms: [theme.a] }, { id: 'topic', terms: [theme.b] }],
        excludedTerms: [], minimumSupportingWorks: 2 }, judgments };
  });
  return { version: 'discovery-eval.1', scope: { projectId, runId }, sourceKind: 'synthetic',
    annotatorKind: 'synthetic', split: 'development', queries };
}
