import React, { useState, useEffect, useRef } from "react";
export const inject = ["slots", "locale", "connection"];
const nav = [
  "概览待办",
  "产品项目",
  "博主发现",
  "合作管理",
  "内容生产",
  "任务中心",
  "连接设置",
];
const labels = {
  pending: "待评估",
  confirmed: "已确认",
  excluded: "已排除",
  succeeded: "已完成",
};
const css = `.media-ops{font:14px/1.6 system-ui,sans-serif;padding:28px;color:inherit;height:100%;overflow:auto;box-sizing:border-box}.media-ops *{box-sizing:border-box}.media-ops h1{font-size:25px;margin:0}.media-ops h2{font-size:18px}.media-ops header{display:flex;gap:24px;justify-content:space-between;align-items:center;margin-bottom:22px}.media-ops nav{display:flex;gap:8px;flex-wrap:wrap;border-bottom:1px solid #8884;padding-bottom:16px;margin-bottom:24px}.media-ops button,.media-ops input,.media-ops select,.media-ops textarea{font:inherit;border:1px solid #8886;border-radius:7px;padding:8px 12px;color:inherit;background:transparent}.media-ops button{cursor:pointer}.media-ops button.active,.media-ops button.primary{background:#217267;color:white;border-color:#217267}.media-ops button:disabled{opacity:.5;cursor:wait}.media-ops label{display:block;margin-bottom:14px}.media-ops label input,.media-ops label textarea{display:block;width:100%;margin-top:5px}.media-ops textarea{min-height:100px;resize:vertical}.media-ops .grid{display:grid;grid-template-columns:minmax(300px,1fr) minmax(350px,1.3fr);gap:24px}.media-ops .card{border:1px solid #8884;border-radius:12px;padding:20px;margin-bottom:16px}.media-ops .muted{opacity:.68}.media-ops .error{border:1px solid #cc685a;padding:14px;border-radius:8px;margin-bottom:16px}.media-ops .actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.media-ops .candidate{display:block;width:100%;text-align:left;margin:8px 0}.media-ops .badge{font-size:12px;border:1px solid #8885;padding:2px 8px;border-radius:20px}.media-ops a{color:#259a87}.media-ops pre{white-space:pre-wrap;word-break:break-word}.media-ops .stats{display:flex;gap:16px}.media-ops .stats strong{display:block;font-size:28px}@media(max-width:850px){.media-ops{padding:16px}.media-ops .grid{display:block}.media-ops header{align-items:flex-start;flex-direction:column}}`;
export function apply(ctx) {
  ctx.effect(() =>
    ctx.locale.register("mediaOps", {
      zh: { title: "新媒体运营" },
      en: { title: "Media operations" },
    }),
  );
  ctx.effect(() => {
    const style = document.createElement("style");
    style.dataset.plugin = "videoline-media-ops";
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  });
  const call = async (command, input) => {
    const result = await ctx.connection.rpc.call("/api", "mediaops.command", {
      command,
      input,
    });
    if (!result.ok)
      throw new Error(`${result.error.code}：${result.error.message}`);
    return result.value;
  };
  ctx.slots.inject("main", () =>
    ctx.slots.register(
      { name: "main", key: "media-ops", locale: "mediaOps" },
      () => <Workbench call={call} />,
    ),
  );
  ctx.slots.inject("sidebar.panellist", () =>
    ctx.slots.register(
      {
        name: "sidebar.panellist",
        id: "media-ops",
        order: 8,
        label: () => "新媒体运营",
        locale: "mediaOps",
      },
      () => <span aria-hidden="true">◈</span>,
    ),
  );
}
function Field({
  label,
  name,
  area = false,
  required = true,
  defaultValue = "",
  value,
  onChange,
}) {
  const id = React.useId();
  const props = value === undefined ? { defaultValue } : { value, onChange };
  return (
    <div style={{ marginBottom: 14 }}>
      <label htmlFor={id} style={{ marginBottom: 4 }}>
        {label}
      </label>
      {area ? (
        <textarea
          style={{ display: "block", width: "100%" }}
          id={id}
          name={name}
          required={required}
          {...props}
        />
      ) : (
        <input
          style={{ display: "block", width: "100%" }}
          id={id}
          name={name}
          required={required}
          {...props}
        />
      )}
    </div>
  );
}
function Workbench({ call }) {
  const [page, setPage] = useState("概览待办"),
    [projectId, setProject] = useState(""),
    [snapshot, setSnapshot] = useState({ projects: [] }),
    [selected, setSelected] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [cap, setCap] = useState(null);
  const generation = useRef(0),
    pending = useRef(new Map()),
    activeProject = useRef(projectId),
    root = useRef(null);
  activeProject.current = projectId;
  const reload = async (p = activeProject.current) => {
    const g = ++generation.current;
    const data = await call("snapshot", { projectId: p || undefined });
    if (g === generation.current && p === activeProject.current)
      setSnapshot(data);
  };
  const leave = (action) => {
    if (
      root.current?.querySelector('form[data-dirty="true"]') &&
      !window.confirm("存在未保存的输入。确认放弃这些输入并切换？")
    )
      return;
    action();
  };
  useEffect(() => {
    const guard = (e) => {
      if (root.current?.querySelector('form[data-dirty="true"]')) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, []);
  useEffect(() => {
    let active = true;
    reload(projectId).catch((e) => active && setError(e.message));
    return () => {
      active = false;
      generation.current++;
    };
  }, [projectId]);
  useEffect(() => {
    call("capabilities", {})
      .then(setCap)
      .catch((e) => setError(e.message));
  }, []);
  const candidate = snapshot.candidates?.find((c) => c.id === selected);
  const loadMore = async () => {
    const target = activeProject.current;
    const g = generation.current;
    setBusy(true);
    try {
      const data = await call("snapshot", {
        projectId: target,
        cursor: snapshot.nextCursor,
      });
      if (target === activeProject.current && g === generation.current)
        setSnapshot((previous) => ({
          ...data,
          candidates: [...previous.candidates, ...data.candidates],
        }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const mutate = async (command, input) => {
    setBusy(true);
    setError("");
    setNotice("");
    const key = JSON.stringify({ command, input });
    let op = pending.current.get(key);
    if (!op) {
      op = crypto.randomUUID();
      pending.current.set(key, op);
    }
    try {
      const result = await call(command, { ...input, operationId: op });
      pending.current.delete(key);
      if (result.projectId) {
        activeProject.current = result.projectId;
        setProject(result.projectId);
        await reload(result.projectId);
      } else if (activeProject.current === input.projectId)
        await reload(input.projectId);
      setNotice("已保存。");
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const submit =
    (command, extra = {}, transform = (x) => x) =>
    async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      try {
        const fields = transform(Object.fromEntries(new FormData(form)));
        if (await mutate(command, { projectId, ...extra, ...fields })) {
          form.reset();
          delete form.dataset.dirty;
        }
      } catch (err) {
        setError(err.message);
      }
    };
  return (
    <section
      className="media-ops"
      ref={root}
      onInput={(e) => {
        const form = e.target.closest("form");
        if (form) form.dataset.dirty = "true";
      }}
    >
      <header>
        <div>
          <span className="muted">VIDEOLINE · 运营工作台</span>
          <h1>新媒体运营</h1>
        </div>
        <select
          aria-label="当前项目"
          disabled={busy}
          value={projectId}
          onChange={(e) => {
            const next = e.target.value;
            leave(() => {
              activeProject.current = next;
              setProject(next);
              setSelected("");
            });
          }}
        >
          <option value="">选择项目</option>
          {snapshot.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.data.name}
            </option>
          ))}
        </select>
      </header>
      <nav>
        {nav.map((n) => (
          <button
            key={n}
            disabled={busy}
            className={page === n ? "active" : ""}
            onClick={() => leave(() => setPage(n))}
          >
            {n}
          </button>
        ))}
      </nav>
      {error && (
        <div role="alert" className="error">
          {error}
          <p>
            输入草稿已保留。网络结果未知时请重试同一操作；版本冲突时先刷新核对。
          </p>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="actions">
        <span className="muted">
          {snapshot.project?.data.name ?? "尚未选择项目"}
        </span>
        <button
          disabled={busy}
          onClick={() =>
            leave(() => reload().catch((e) => setError(e.message)))
          }
        >
          刷新数据
        </button>
      </div>
      {["博主发现", "合作管理"].includes(page) && projectId && (
        <div className="actions">
          <span className="muted">
            已加载 {snapshot.candidates?.length ?? 0} /{" "}
            {snapshot.summary?.total ?? 0} 位候选
          </span>
          {snapshot.nextCursor && (
            <button disabled={busy} onClick={loadMore}>
              加载更多候选
            </button>
          )}
        </div>
      )}
      {page === "概览待办" && (
        <>
          <h2>今天从这里开始</h2>
          <div className="stats">
            <div className="card">
              <strong>{snapshot.summary?.pending ?? 0}</strong>待评估候选
            </div>
            <div className="card">
              <strong>{snapshot.summary?.confirmed ?? 0}</strong>已确认名单
            </div>
          </div>
          <p>
            先建立产品项目，再导入有来源的博主与作品资料。分析引用证据后，由人员确认名单。
          </p>
          <button
            className="primary"
            onClick={() => setPage(projectId ? "博主发现" : "产品项目")}
          >
            {projectId ? "导入候选" : "建立产品项目"}
          </button>
        </>
      )}
      {page === "产品项目" && (
        <div className="grid">
          <form className="card" onSubmit={submit("createProject")}>
            <h2>建立产品与项目</h2>
            <Field label="项目名称" name="name" />
            <Field label="产品名称" name="productName" />
            <Field label="目标人群与使用场景" name="audience" area />
            <Field label="卖点与可验证依据" name="sellingPoints" area />
            <Field
              label="禁用表述与品牌要求"
              name="constraints"
              area
              required={false}
            />
            <button className="primary" disabled={busy}>
              保存为产品版本 1
            </button>
          </form>
          <div className="card">
            <h2>当前确认资料</h2>
            {snapshot.product ? (
              <>
                <h3>{snapshot.product.data.name}</h3>
                <p>版本 {snapshot.product.version}</p>
                <p>{snapshot.product.data.audience}</p>
                <p>{snapshot.product.data.sellingPoints}</p>
                <p>{snapshot.product.data.constraints}</p>
              </>
            ) : (
              <p>选择或建立项目后显示资料。</p>
            )}
          </div>
        </div>
      )}
      {page === "博主发现" && (
        <>
          <h2>候选与证据</h2>
          <p className="muted">
            平台搜索尚未通过真实账号验收。可导入人工整理的 JSON 名单；每批最多
            100 位，未知指标填写 null。
          </p>
          <details className="card">
            <summary>导入名单</summary>
            <p>
              每行包含 platform、stableId、name、profileUrl、works。作品包含
              externalId、title、url、observedAt，可补充 excerpt 和 views。支持
              douyin / xiaohongshu / bilibili。
            </p>
            <form
              onSubmit={submit("importCandidates", {}, (x) => ({
                ...x,
                rows: JSON.parse(x.rows),
              }))}
            >
              <Field label="资料来源说明" name="source" />
              <Field label="候选 JSON 数组" name="rows" area />
              <button disabled={busy || !projectId}>校验并导入</button>
            </form>
          </details>
          <div className="grid">
            <div>
              {snapshot.candidates?.map((c) => (
                <button
                  key={c.id}
                  className={`candidate ${selected === c.id ? "active" : ""}`}
                  disabled={busy}
                  onClick={() => leave(() => setSelected(c.id))}
                >
                  <strong>{c.data.name}</strong> · {c.platform}
                  <br />
                  {labels[c.status]} · {c.evidence.length} 条证据 · 版本{" "}
                  {c.version}
                </button>
              ))}
              {!snapshot.candidates?.length && <p>当前项目没有候选。</p>}
            </div>
            <div>
              {candidate && (
                <div className="card" key={candidate.id}>
                  <h2>{candidate.data.name}</h2>
                  <p className="muted">
                    显示最近 {candidate.evidence.length} /{" "}
                    {candidate.evidenceCount} 条证据及最近 10 条分析。
                  </p>
                  <a
                    href={candidate.data.profileUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    打开博主主页
                  </a>
                  {candidate.evidence.map((e) => (
                    <article className="card" key={e.id}>
                      <a href={e.data.url} target="_blank" rel="noreferrer">
                        {e.data.title}
                      </a>
                      <p>{e.data.excerpt ?? "只有标题，内容待补充"}</p>
                      <small>
                        播放量：{e.data.views ?? "未知"} · 观察：
                        {e.data.observedAt}
                        <br />
                        来源：{e.data.source}
                      </small>
                    </article>
                  ))}
                  <h3>分析记录</h3>
                  {candidate.analyses.map((a) => (
                    <div key={a.id}>
                      <p>{a.data.reason}</p>
                      <p className="muted">限制：{a.data.limitations}</p>
                      <small>
                        产品版本 {a.product_version} · 引用{" "}
                        {a.data.evidenceIds.length} 条证据
                      </small>
                    </div>
                  ))}
                  <form
                    onSubmit={submit("submitAnalysis", {
                      candidateId: candidate.id,
                      expectedVersion: candidate.version,
                      productVersion: snapshot.product?.version,
                      evidenceIds: candidate.evidence.map((e) => e.id),
                    })}
                  >
                    <Field label="基于所列证据的匹配判断" name="reason" area />
                    <Field label="缺失信息与判断限制" name="limitations" area />
                    <button disabled={busy || !candidate.evidence.length}>
                      保存带证据分析
                    </button>
                  </form>
                  <form
                    onSubmit={submit("decideCandidate", {
                      candidateId: candidate.id,
                      expectedVersion: candidate.version,
                    })}
                  >
                    <Field label="名单决定原因" name="reason" />
                    <select name="status">
                      <option value="confirmed">确认加入合作名单</option>
                      <option value="excluded">排除</option>
                      <option value="pending">保持待评估</option>
                    </select>
                    <button disabled={busy}>人员确认</button>
                  </form>
                </div>
              )}
            </div>
          </div>
        </>
      )}
      {page === "合作管理" && (
        <>
          <h2>人工联系与跟进</h2>
          <p>
            自动私信未验收。打开账号或复制文案不会标记已联系；请在实际发送后补录。
          </p>
          {snapshot.candidates
            ?.filter((c) => c.collaboration)
            .map((c) => (
              <div className="card" key={c.id}>
                <h3>
                  {c.data.name} ·{" "}
                  {c.collaboration.data.stage === "contacted"
                    ? "已联系"
                    : "待联系"}
                </h3>
                <a href={c.data.profileUrl} target="_blank" rel="noreferrer">
                  打开账号
                </a>
                {c.collaboration.data.history.map((h) => (
                  <p key={h.id}>
                    {h.sentAt} · {h.channel} · 发送账号 {h.sender}
                    <br />
                    {h.body}
                    <br />
                    <small>人员补录</small>
                  </p>
                ))}
                <form
                  onSubmit={submit("recordContact", {
                    candidateId: c.id,
                    expectedVersion: c.collaboration.version,
                  })}
                >
                  <Field
                    label="实际发送时间（含时区，如 2026-11-25T15:00:00+08:00）"
                    name="sentAt"
                  />
                  <Field label="实际渠道" name="channel" />
                  <Field label="己方发送账号" name="sender" />
                  <Field label="已发送正文" name="body" area />
                  <button disabled={busy}>记录实际联系</button>
                </form>
              </div>
            ))}
        </>
      )}
      {page === "内容生产" && (
        <>
          <h2>脚本与审核</h2>
          <p className="muted">
            目前支持脚本文稿与具体版本审核。数字人、配音与自动发布尚未验收；批准仅用于文稿准备，不表示授权发送或发布。
          </p>
          <DocumentPanel
            key={`${projectId}-script`}
            kind="script"
            projectId={projectId}
            snapshot={snapshot}
            mutate={mutate}
            busy={busy}
            leave={leave}
          />
        </>
      )}
      {page === "任务中心" && (
        <>
          <h2>任务与操作记录</h2>
          {snapshot.tasks?.map((t) => (
            <div className="card" key={t.id}>
              <strong>
                {t.data.kind === "manual_import" ? "名单导入" : t.data.kind}
              </strong>{" "}
              · {labels[t.state] ?? t.state}
              <p>任务编号 {t.id}</p>
              <p>来源：{t.data.source}</p>
            </div>
          ))}
          <details>
            <summary>业务事件</summary>
            {snapshot.events?.map((e) => (
              <p key={e.seq}>
                {e.created_at} · {e.type}
              </p>
            ))}
          </details>
        </>
      )}
      {page === "连接设置" && (
        <>
          <h2>能力验证状态</h2>
          <div className="card">
            <p>人工导入：可用，每批 100 位。</p>
            <p>抖音 / 小红书 / B站：搜索、消息、发布分别待真实验证。</p>
            <p>数字人视频：外部服务依赖待验证。</p>
            <p>本地退出后不继续调度；外部已受理任务仍可能运行。</p>
          </div>
          <details>
            <summary>能力明细</summary>
            <pre>{JSON.stringify(cap, null, 2)}</pre>
          </details>
        </>
      )}
      {page === "合作管理" && (
        <>
          <h2>邀约准备与审核</h2>
          <DocumentPanel
            key={`${projectId}-invitation`}
            kind="invitation"
            projectId={projectId}
            snapshot={snapshot}
            mutate={mutate}
            busy={busy}
            leave={leave}
          />
        </>
      )}
      {page === "产品项目" && snapshot.product && (
        <details className="card">
          <summary>确认或修订当前产品资料（创建新版本）</summary>
          <p>
            当前资料：
            {snapshot.product.data.confirmed ? "已由人员确认" : "待人员确认"}
            。旧版本与引用它的分析会保留。
          </p>
          <form
            key={`${projectId}-${snapshot.product.version}`}
            onSubmit={submit("updateProduct", {
              expectedVersion: snapshot.project.version,
            })}
          >
            <Field
              label="修订产品名称"
              name="productName"
              defaultValue={snapshot.product.data.name}
            />
            <Field
              label="修订目标人群与场景"
              name="audience"
              area
              defaultValue={snapshot.product.data.audience}
            />
            <Field
              label="修订卖点与依据"
              name="sellingPoints"
              area
              defaultValue={snapshot.product.data.sellingPoints}
            />
            <Field
              label="修订表达要求"
              name="constraints"
              area
              required={false}
              defaultValue={snapshot.product.data.constraints}
            />
            <button disabled={busy}>人员确认并保存新版本</button>
          </form>
        </details>
      )}
    </section>
  );
}
function DocumentPanel({ kind, projectId, snapshot, mutate, busy, leave }) {
  const empty = () => ({
    kind,
    title: "",
    body: "",
    sender: "",
    candidateId: "",
    productVersion: snapshot.product?.version,
  });
  const [draft, setDraft] = useState(empty);
  const docs = (snapshot.documents ?? []).filter((d) => d.kind === kind);
  const change = (e) => setDraft({ ...draft, [e.target.name]: e.target.value });
  const save = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (
      await mutate("saveDocument", {
        projectId,
        ...draft,
        productVersion: draft.productVersion ?? snapshot.product?.version,
      })
    ) {
      setDraft(empty());
      delete form.dataset.dirty;
    }
  };
  if (!projectId) return <p>请先选择产品项目。</p>;
  return (
    <div className="grid">
      <form className="card" onSubmit={save}>
        <h3>
          {draft.documentId ? `修订版本 ${draft.expectedVersion}` : "新建文稿"}
        </h3>
        <p>引用产品版本 {draft.productVersion ?? snapshot.product?.version}</p>
        <Field
          label="文稿标题"
          name="title"
          value={draft.title}
          onChange={change}
        />
        <Field
          label="文稿正文"
          name="body"
          area
          value={draft.body}
          onChange={change}
        />
        {kind === "invitation" && (
          <>
            <label>
              收件博主
              <select
                name="candidateId"
                value={draft.candidateId}
                onChange={change}
                required
              >
                <option value="">选择已确认博主</option>
                {snapshot.candidates
                  ?.filter((c) => c.status === "confirmed")
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.data.name}
                    </option>
                  ))}
              </select>
            </label>
            <Field
              label="己方运营账号"
              name="sender"
              value={draft.sender}
              onChange={change}
            />
          </>
        )}
        <p className="muted">当前仅支持纯文本，无附件。保存后可申请审核。</p>
        <button className="primary" disabled={busy}>
          保存文稿版本
        </button>
      </form>
      <div>
        {docs.map((d) => {
          const review = snapshot.reviews?.find(
            (r) =>
              r.document_id === d.id &&
              r.version === d.version &&
              r.state === "pending",
          );
          const approval = snapshot.approvals?.find(
            (a) =>
              a.data.documentId === d.id &&
              a.data.version === d.version &&
              Date.parse(a.expires_at) > Date.now(),
          );
          const recipient = snapshot.candidates?.find(
            (c) => c.id === d.data.candidateId,
          );
          return (
            <article className="card" key={d.id}>
              <h3>
                {d.data.title} · v{d.version}
              </h3>
              <span className="badge">
                {approval
                  ? "已批准当前版本"
                  : review
                    ? "待审核"
                    : "草稿 / 需重新审核"}
              </span>
              <p>
                产品版本 {d.data.productVersion}
                {kind === "invitation"
                  ? ` · 对象 ${recipient?.data.name ?? "未知"} · 账号 ${d.data.sender}`
                  : ""}
              </p>
              <p style={{ whiteSpace: "pre-wrap" }}>{d.data.body}</p>
              {approval && <p>有效期至 {approval.expires_at} · 仅文稿准备</p>}
              <div className="actions">
                <button
                  disabled={busy}
                  onClick={() =>
                    leave(() =>
                      setDraft({
                        ...d.data,
                        kind,
                        documentId: d.id,
                        expectedVersion: d.version,
                      }),
                    )
                  }
                >
                  修订为新版本
                </button>
                <button
                  disabled={busy || !!review || !!approval}
                  onClick={() =>
                    mutate("requestReview", {
                      projectId,
                      documentId: d.id,
                      expectedVersion: d.version,
                    })
                  }
                >
                  申请审核
                </button>
                {review && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      mutate("approveReview", {
                        projectId,
                        reviewId: review.id,
                        expectedVersion: d.version,
                        expiresAt: new Date(
                          Date.now() + 86400000,
                        ).toISOString(),
                      })
                    }
                  >
                    人员批准此版本（24 小时）
                  </button>
                )}
              </div>
            </article>
          );
        })}
        {!docs.length && (
          <p>当前尚无{kind === "script" ? "脚本" : "邀约"}文稿。</p>
        )}
      </div>
    </div>
  );
}
