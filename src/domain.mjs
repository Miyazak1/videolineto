import { createHash } from "node:crypto";
export class BusinessError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
export function demand(value, code, message) {
  if (!value) throw new BusinessError(code, message);
}
export function text(value, name, max = 10000) {
  demand(
    typeof value === "string" && value.trim().length > 0 && value.length <= max,
    "invalid_input",
    `${name} 必须为 1–${max} 字符`,
  );
  return value.trim();
}
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  return value;
}
export const digest = (value) =>
  createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
export const platforms = ["douyin", "xiaohongshu", "bilibili"];
export function url(value) {
  let parsed;
  try {
    parsed = new URL(text(value, "来源链接", 2048));
  } catch {
    demand(false, "invalid_input", "来源链接格式无效");
  }
  demand(
    parsed.protocol === "https:" && !parsed.username && !parsed.password,
    "invalid_input",
    "来源必须为不含凭据的 HTTPS 链接",
  );
  return parsed.href;
}
export function normalizeRows(rows) {
  demand(
    Array.isArray(rows) && rows.length > 0 && rows.length <= 100,
    "invalid_input",
    "每批导入 1–100 位候选",
  );
  return rows.map((row) => {
    demand(
      row && typeof row === "object" && !Array.isArray(row),
      "invalid_input",
      "候选必须为对象",
    );
    demand(platforms.includes(row.platform), "invalid_input", "不支持的平台");
    const stableId = text(row.stableId, "平台稳定 ID", 200);
    demand(
      Array.isArray(row.works ?? []) && (row.works ?? []).length <= 20,
      "invalid_input",
      "作品必须为最多20项的数组",
    );
    const works = (row.works ?? []).map((w) => {
      demand(
        w && typeof w === "object" && !Array.isArray(w),
        "invalid_input",
        "作品必须为对象",
      );
      return {
        externalId: text(w.externalId, "作品 ID", 200),
        title: text(w.title, "标题", 2000),
        url: platformUrl(w.url, row.platform),
        excerpt:
          typeof w.excerpt === "string" ? w.excerpt.slice(0, 10000) : null,
        views: w.views == null ? null : w.views,
        observedAt: text(w.observedAt, "数据观察时间", 64),
      };
    });
    demand(works.length <= 20, "invalid_input", "每位候选最多 20 条作品");
    for (const w of works) {
      demand(
        Number.isFinite(Date.parse(w.observedAt)),
        "invalid_input",
        "观察时间无效",
      );
      demand(
        w.views === null || (Number.isSafeInteger(w.views) && w.views >= 0),
        "invalid_input",
        "播放量必须为非负整数或 null",
      );
    }
    return {
      platform: row.platform,
      stableId,
      name: text(row.name, "昵称", 200),
      profileUrl: platformUrl(row.profileUrl, row.platform),
      works,
    };
  });
}
function platformUrl(value, platform) {
  const result = url(value);
  const host = new URL(result).hostname;
  const domains = {
    douyin: ["douyin.com", "iesdouyin.com"],
    xiaohongshu: ["xiaohongshu.com", "xhslink.com"],
    bilibili: ["bilibili.com", "b23.tv"],
  }[platform];
  demand(
    domains.some((domain) => host === domain || host.endsWith(`.${domain}`)),
    "invalid_input",
    "主页和作品链接必须属于对应平台",
  );
  return result;
}
