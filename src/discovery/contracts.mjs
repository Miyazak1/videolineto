// Planning contract only. Paths are vendor documentation, not account-tested capabilities.
const reference = 'https://github.com/TikHub/TikHub-API-Python-SDK/blob/main/docs/reference.md';
const action = (method, path, required, pagination = null, source = reference) =>
  ({ method, path, required, pagination, source, verification: 'not_run', priceMicrousd: null });
export const discoveryContract = {
  version: 'discovery-r0.1', provider: 'tikhub', providerKind: 'third_party',
  baseUrl: 'https://api.tikhub.io', checkedAt: '2026-12-02', liveEnabled: false,
  platforms: {
    douyin: {
      identity: { creator: 'sec_user_id', work: 'aweme_id' },
      unavailableMetrics: [],
      metricTargets: ['plays', 'likes', 'comments', 'favorites', 'shares'],
      actions: {
        searchCreators: action('POST', '/api/v1/douyin/search/fetch_user_search_v2', ['keyword'], 'cursor'),
        searchWorks: action('POST', '/api/v1/douyin/search/fetch_video_search_v2', ['keyword'], 'cursor'),
        profile: action('GET', '/api/v1/douyin/app/v3/handler_user_profile', ['sec_user_id']),
        works: action('GET', '/api/v1/douyin/app/v3/fetch_user_post_videos', ['sec_user_id'], 'max_cursor'),
        detail: action('GET', '/api/v1/douyin/app/v3/fetch_one_video_v2', ['aweme_id']),
        statistics: action('GET', '/api/v1/douyin/app/v3/fetch_multi_video_statistics', ['aweme_ids'], null,
          'https://docs.tikhub.io/256258480e0'),
      },
      statisticsBatchMax: 50,
    },
    xiaohongshu: {
      identity: { creator: 'user_id', work: 'note_id' },
      unavailableMetrics: ['plays'],
      metricTargets: ['likes', 'comments', 'favorites', 'shares'],
      actions: {
        searchCreators: action('GET', '/api/v1/xiaohongshu/app_v2/search_users', ['keyword'], 'page/search_id'),
        searchWorks: action('GET', '/api/v1/xiaohongshu/app_v2/search_notes', ['keyword'], 'page/search_id'),
        profile: action('GET', '/api/v1/xiaohongshu/app_v2/get_user_info', ['user_id']),
        works: action('GET', '/api/v1/xiaohongshu/app_v2/get_user_posted_notes', ['user_id'], 'cursor'),
        detail: action('GET', '/api/v1/xiaohongshu/app_v2/get_image_note_detail', ['note_id']),
      },
    },
    bilibili: {
      identity: { creator: 'uid', work: 'bvid' },
      unavailableMetrics: [],
      metricTargets: ['plays', 'likes', 'comments', 'favorites', 'shares', 'coins', 'danmaku'],
      actions: {
        searchCreators: action('GET', '/api/v1/bilibili/app/fetch_search_by_type', ['keyword', 'search_type'], 'cursor'),
        searchWorks: action('GET', '/api/v1/bilibili/app/fetch_search_by_type', ['keyword', 'search_type'], 'cursor'),
        profile: action('GET', '/api/v1/bilibili/web/fetch_user_profile', ['uid']),
        works: action('GET', '/api/v1/bilibili/web/fetch_user_post_videos', ['uid'], 'pn'),
        detail: action('GET', '/api/v1/bilibili/web/fetch_one_video_v3', ['url']),
      },
    },
  },
};

// Mutation must not change the baseline for another plan in the same process.
function freeze(value) {
  for (const child of Object.values(value)) if (child && typeof child === 'object') freeze(child);
  return Object.freeze(value);
}
freeze(discoveryContract);
