import React, { useEffect, useState } from "react";
import {
  Sparkles,
  FileText,
  Link2,
  RefreshCw,
  ShieldCheck,
  ArrowUpRight,
  FlaskConical,
  ChevronRight,
  CheckCircle2,
  Play,
  Pause,
  Layers3,
} from "lucide-react";
const go = "https://opencode.ai/zen/go/v1/chat/completions";
const official = "https://opencode.ai/inference/openai/v1/chat/completions";
const model = "deepseek-v4.1-flash";
type Props = { [key: string]: any };
const labels: any = {
  novelty: "创新增量",
  rigor: "实验质量",
  usefulness: "研究价值",
  reproduction: "可复现性",
};
const statuses: any = {
  queued: "等待总结",
  working: "正在分析",
  failed: "需重试",
  missing: "缺摘要",
};
const pickFile = async () => window.desktop.chooseSource("document");
function Reviewed({ review: r, api }: Props) {
  const [checks, setChecks] = useState<any>({});
  const check = async (url: string) => {
    setChecks((p: any) => ({ ...p, [url]: "正在核验…" }));
    try {
      const status = await api("ai", { op: "code", id: r.id, url });
      setChecks((p: any) => ({ ...p, [url]: status }));
    } catch (e: any) {
      setChecks((p: any) => ({ ...p, [url]: e.message }));
    }
  };
  const a = r.data;
  const quote = (x: any, i: number) => (
    <div key={i} className="quote">
      {x.finding && <div>{x.finding}</div>}
      <small>
        {x.source === "A" ? "摘要" : "PDF 第 " + x.source.slice(1) + " 页"}
      </small>
      <blockquote>{x.quote}</blockquote>
    </div>
  );
  return (
    <div className="review">
      <div className="row between wrap">
        <span className="row">
          <Sparkles />
          {r.level}
        </span>
        <div className="row">
          {r.quality && <span className="badge quality">{r.quality}</span>}
          <b>{a.score} / 100</b>
        </div>
      </div>
      <p>{a.summary}</p>
      <div className="metrics">
        {Object.keys(labels).map((k) => (
          <div key={k}>
            <small>{labels[k]}</small>
            <b>{a.scores[k]} / 10</b>
            <meter value={a.scores[k]} max={10} />
          </div>
        ))}
      </div>
      <details>
        <summary>评分依据与比较范围</summary>
        <p>{a.rationale}</p>
        <small>
          创新 40% · 实验 30% · 价值 20% · 复现
          10%。仅在本地论文库内查找更早发表的相关工作。
        </small>
        {a.prior.map((v: any, i: number) => (
          <details key={i}>
            <summary>
              B{i + 1} · {v.title}
            </summary>
            <small>
              {v.year} · {v.id}
            </small>
            <p>{v.abstract}</p>
          </details>
        ))}
        {!a.prior.length && <p>库内缺乏可比较的前作，不能确认首创性。</p>}
      </details>
      <h4>方法与创新</h4>
      <p>{a.method}</p>
      <p>{a.innovation}</p>
      <h4>实验结果与原文</h4>
      {a.experiments.map(quote)}
      {!a.experiments.length && <p>没有通过原文核对的实验结果。</p>}
      {!!a.evidence.length && (
        <details>
          <summary>方法证据 · {a.evidence.length} 条原文</summary>
          {a.evidence.map(quote)}
        </details>
      )}
      {!!a.rejected && (
        <small>已剔除 {a.rejected} 条无法定位或数据不匹配的引用。</small>
      )}
      <h4>局限与可借鉴改进</h4>
      <p>{a.limitations}</p>
      <p>{a.improvements}</p>
      <h4>代码线索</h4>
      {a.code?.length ? (
        a.code.map((url: string) => (
          <p key={url}>
            <a href={url} target="_blank" rel="noreferrer">
              {url} ↗
            </a>{" "}
            · 原文提及，归属与许可待核
            <br />
            <button className="text" onClick={() => check(url)}>
              在 GitHub 核验公开状态
            </button>{" "}
            {checks[url]}
          </p>
        ))
      ) : (
        <p>当前材料中未识别出 GitHub 仓库链接。</p>
      )}
      <small>
        {r.model} · {r.created.replace("T", " ")}
        {r.usage?.total_tokens ? " · " + r.usage.total_tokens + " tokens" : ""}
        <br />
        核对仅确认摘录存在，模型解读和数值含义仍需复核。
      </small>
    </div>
  );
}
function Preview({ value: v, cancel, submit, busy }: Props) {
  const [marked, set] = useState<string[]>([]);
  const list = v.options?.filter((x: any) => marked.includes(x.label)) || [];
  return (
    <div className="review">
      <h3>确认发送范围</h3>
      <p>
        {v.model}
        <br />
        {v.endpoint}
      </p>
      {v.options ? (
        <>
          <small>
            将发送当前论文分析、标题与以下勾选的资料。最多 6
            项，含文件名和位置标签。请检查未公开内容与敏感信息。
          </small>
          <div className="scrollbox">
            {v.options.map((x: any) => (
              <label className="source" key={x.label}>
                <div className="row">
                  <input
                    type="checkbox"
                    checked={marked.includes(x.label)}
                    disabled={marked.length >= 6 && !marked.includes(x.label)}
                    onChange={(e) =>
                      set(
                        e.target.checked
                          ? [...marked, x.label]
                          : marked.filter((s) => s !== x.label),
                      )
                    }
                  />
                  <b>
                    {x.label} · {x.title}
                  </b>
                </div>
                <span className="pre">{x.text}</span>
              </label>
            ))}
          </div>
        </>
      ) : (
        <>
          <p>
            {v.level} · {Object.keys(v.source).length} 页 ·{" "}
            {Object.values<string>(v.source).join("").length} 字符。请确认 PDF
            对应本版本，并允许将提取的文字、标题及库内公开对照摘要发给此接口。
          </p>
          <details>
            <summary>检查即将发送的 PDF 文本</summary>
            <div className="scrollbox">
              {Object.entries<string>(v.source).map(([k, x]) => (
                <p key={k}>
                  {k}　{x}
                </p>
              ))}
            </div>
          </details>
        </>
      )}
      <div className="row wrap">
        <button
          disabled={busy || (v.options && !list.length)}
          className="primary"
          onClick={() => submit(list)}
        >
          {busy ? "处理中…" : "确认发送并分析"}
        </button>
        <button disabled={busy} onClick={cancel}>
          取消
        </button>
      </div>
    </div>
  );
}
export function PaperAI({
  api,
  version,
  projects,
  pid,
  settings,
  tell,
  updated,
}: Props) {
  const [items, Items] = useState<any[]>([]),
    [project, setProject] = useState(pid),
    [reviewId, choose] = useState(0);
  const [busy, Busy] = useState(""),
    [error, ErrorMsg] = useState(""),
    [preview, PreviewState] = useState<any>(null);
  const reviews = items.filter((x) => x.kind === "review");
  const current = reviews.find((x) => x.id === reviewId) || reviews[0];
  const relations = items.filter(
    (x) => x.kind === "relation" && x.project_id === project,
  );
  const permission = projects.find((p: any) => p.id === project)?.cloud_mode;
  const load = () =>
    api("review/" + version.id + "?pid=" + project).then(Items);
  useEffect(() => {
    let alive = true;
    api("review/" + version.id + "?pid=" + project)
      .then((v: any) => {
        if (alive) Items(v);
      })
      .catch((e: any) => tell(e.message));
    return () => {
      alive = false;
    };
  }, [project, version.id]);
  if (!settings) return null;
  const run = async (mode: string, confirmed = false, selected: any[] = []) => {
    Busy(confirmed || mode === "abstract" ? "正在分析，请稍候…" : "准备材料…");
    ErrorMsg("");
    try {
      let path;
      if (!confirmed && mode === "pdf") {
        path = await pickFile();
        if (!path) return;
      }
      const data = {
        mode,
        path,
        eid: version.id,
        pid: project,
        review: current?.id,
        selected,
        revision: preview?.revision || settings.revision,
        token: preview?.token,
      };
      if (mode !== "abstract" && !confirmed) {
        PreviewState({
          ...(await api("ai", { ...data, op: "preview" })),
          mode,
        });
        return;
      }
      const id = await api("ai", { ...data, op: "manual" });
      if (mode !== "link") choose(id);
      PreviewState(null);
      await load();
      await updated();
      tell("分析已保存到本机");
    } catch (e: any) {
      ErrorMsg(e.message);
    } finally {
      Busy("");
    }
  };
  return (
    <section className="analysis">
      <div className="row between wrap">
        <h3>AI 精读</h3>
        <small>{settings.model}</small>
      </div>
      <p>
        摘要初评使用公开摘要和库内对照摘要。精读逐页提取 PDF
        文本，发送前可核对。
      </p>
      <div className="row wrap">
        <button
          className="primary"
          disabled={!!busy || version.abstract.trim().length < 100}
          onClick={() => run("abstract")}
        >
          <Sparkles />
          摘要初评
        </button>
        {version.edition_key.startsWith("arxiv:") && (
          <button
            className="outline"
            disabled={!!busy}
            onClick={() => run("arxiv")}
          >
            读取 arXiv 全文
          </button>
        )}
        <button
          className="outline"
          disabled={!!busy}
          onClick={() => run("pdf")}
        >
          <FileText />
          选择 PDF 精读
        </button>
      </div>
      {version.abstract.trim().length < 100 && (
        <small>摘要缺失或太短，请补充 PDF。</small>
      )}
      {busy && (
        <p className="row">
          <RefreshCw size={16} className="spin" />
          {busy}
        </p>
      )}
      {error && (
        <div role="alert" className="warning">
          {error}
        </div>
      )}
      {preview && preview.mode !== "link" && (
        <Preview
          value={preview}
          busy={busy}
          cancel={() => PreviewState(null)}
          submit={() => run(preview.mode, true)}
        />
      )}
      {reviews.length > 1 && (
        <label>
          历史分析
          <select
            value={current?.id}
            onChange={(e) => {
              choose(+e.target.value);
              PreviewState(null);
            }}
          >
            {reviews.map((x) => (
              <option key={x.id} value={x.id}>
                #{x.id} · {x.level} · {x.model} · {x.created}
              </option>
            ))}
          </select>
        </label>
      )}
      {current && <Reviewed key={current.id} review={current} api={api} />}
      <h4>与已有研究关联</h4>
      {!current ? (
        <p>先完成摘要初评或 PDF 精读。</p>
      ) : !projects.length ? (
        <p>在「研究项目」新建项目，记录目标、实验或导入文档。</p>
      ) : (
        <>
          <div className="row wrap">
            <select
              aria-label="分析关联项目"
              value={project}
              disabled={!!busy}
              onChange={(e) => {
                setProject(+e.target.value);
                PreviewState(null);
                ErrorMsg("");
              }}
            >
              {projects.map((x: any) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
            <button
              disabled={!!busy || permission === "local"}
              className="outline"
              onClick={() => run("link")}
            >
              <Link2 />
              选择项目证据
            </button>
          </div>
          {permission === "local" && (
            <p>
              项目当前仅限本机。请在「研究项目 →
              项目设置」选择逐次确认或限范围分析。
            </p>
          )}
          {preview?.mode === "link" && (
            <Preview
              key={project}
              value={preview}
              busy={busy}
              cancel={() => PreviewState(null)}
              submit={(list: any) => run("link", true, list)}
            />
          )}
          {relations.map((r: any) => (
            <div key={r.id} className="review">
              <small>
                关联分析 · 依据报告 #{r.data.review} · {r.model} · {r.created}
              </small>
              <h4>可迁移之处</h4>
              <p>{r.data.connection}</p>
              <h4>反例和适用边界</h4>
              <p>{r.data.conflicts}</p>
              <h4>下一步实验</h4>
              <p>{r.data.experiment}</p>
              <details>
                <summary>项目依据 · {r.context_ref.length} 项</summary>
                {r.context_ref.map((v: any) => (
                  <p key={v.label} className="pre">
                    {v.label} · {v.title}
                    <br />
                    {v.text}
                  </p>
                ))}
              </details>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

const taskLabels: Record<string,string>={
  working:"分析中",queued:"等待中",done:"已评分",failed:"失败",missing:"缺摘要",skipped:"已跳过"
};
function BatchPanel({batch:b,cfg,run,pending,papers,open,configure}:Props) {
 const [filter,select]=useState("all");
 const [limit,more]=useState(20);
 const c=b.counts;
 const total=b.items?.length||0;
 const done=total?total-c.queued-c.working:0;
 const pct=total?Math.floor(done*100/total):0;
 const live=b.state==="running", paused=b.state==="paused", ended=b.state==="finished";
 const current=b.items?.find((t:any)=>t.state==="working");
 const label=ended?"已结束":paused?(current?"正在暂停":"已暂停"):b.waiting?"等待明日额度":live?"运行中":"未开始";
 const action=(action:string)=>run({op:"batch",action,id:b.id});
 const filtered=b.items?.filter((t:any)=>filter==="all"||filter===t.state)||[];
 const pages=filtered.slice(0,limit);
 const left=Math.max(0,cfg.daily-cfg.used);
 const button=(key:string,label:string,icon:React.ReactNode,primary=true)=><button type="button" disabled={!!pending} className={primary?"primary":"outline"} onClick={()=>action(key)}>{icon}{label}</button>
 return <>
 <div className="panel pad batch">
   <div className="row between wrap">
     <h3 className="row"><Layers3 size={19}/>历史论文补评 <span className={"badge "+(paused||b.waiting?"preprint":"")}>{label}</span></h3>
     <div className="row wrap">
       {live&&button("pause","暂停分析",<Pause/>,false)}
       {paused&&button("resume","继续分析",<Play/>)}
       {ended&&!!(c.failed+c.missing)&&button("retry","重试失败及缺摘要项",<RefreshCw/>,false)}
       {(!total||ended)&&!!b.available&&button("start",total?"开始新批次":"开始批量分析",<Play/>)}
     </div>
   </div>
   {!total&&<><h2>{b.available} 篇待分析</h2><p>其中 {b.ready} 篇可直接总结评分，{b.available-b.ready} 篇需先补查摘要。每项成果只选一个有效版本，已生成报告的论文不会重复提交。</p></>}
   {total>0&&<>
     <div className="row between"><h2>已处理 {done} / {total} 篇</h2><strong>{pct}%</strong></div>
     <progress aria-label="批量分析进度" value={done} max={total}/>
     <div className="batchCounts">{["done","working","queued","failed","missing","skipped"].map(k=><div key={k}><small>{taskLabels[k]}</small><b>{c[k]}</b></div>)}</div>
     {current&&<p className="row"><RefreshCw size={16} className="spin"/>{current.title}</p>}
     {b.reason&&<p>{b.reason}{paused&&current?"，待当前请求返回后保存结果。":""}</p>}
     {b.waiting&&<p>今日后台调用已达上限。明天有可用额度时自动继续，也可以调整每日上限。</p>}
     <small>批次 #{b.id} · {b.created.replace("T"," ")} 开始 {b.finished&&" · "+b.finished.replace("T"," ")+" 结束"}</small>
     {ended&&<p>已保存 {c.done} 篇报告。当前库内还有 {b.available} 篇未分析，含缺摘要及失败项。</p>}
   </>}
   <div className="sourceBlock"><div className="row between wrap"><b>今日后台剩余 {left} / {cfg.daily} 次</b><button className="text" onClick={configure}>调整模型与额度 <ChevronRight/></button></div>
   <small>与新论文共用每日上限，优先处理新论文。使用 {cfg.model} 分析公开摘要与库内对照摘要，可能消耗模型额度。缺摘要时按 DOI 补查，证据不足不评分。</small></div>
   <p>可切换页面、最小化或隐藏到托盘。关闭应用会停止后台，重新打开后按原状态恢复。</p>
 </div>
 {total>0&&<div className="panel pad">
 <div className="row between"><h3>处理明细</h3>
 <select aria-label="筛选批量任务" className="batchFilter" value={filter} onChange={e=>{select(e.target.value);more(20)}}><option value="all">全部 · {total}</option>{Object.keys(taskLabels).map(k=><option key={k} value={k}>{taskLabels[k]} · {c[k]}</option>)}</select></div>
 {!pages.length&&<p>没有符合条件的任务。</p>}
 {pages.map((t:any)=>{
   const w=papers.find((x:any)=>x.id===t.work_id)
   return <div key={t.id} className="batchRow">
     <span className={"badge "+(t.state==="done"?"":t.state==="failed"||t.state==="missing"?"preprint":"unknown")}>{taskLabels[t.state]}</span>
     <div><button disabled={!w} onClick={()=>open(w,t.edition_id)}>{t.title}</button>
     <small className="block">{t.message||t.model||t.edition_key}</small></div>
     {t.score!=null?<b>{t.score} 分</b>:w&&t.state==="missing"?<button className="text" onClick={()=>open(w,t.edition_id)}>补充 PDF</button>:null}
   </div>
 })}
 {filtered.length>limit&&<button className="text" onClick={()=>more(limit+30)}>显示更多</button>}
 </div>}
 </>
}
export function Center({ state, api, updated, tell, papers, open }: Props) {
  const [pending, set] = useState(""),
    [error, err] = useState(""),
    [preview, show] = useState<any>(null);
  const cfg = state?.settings;
  const [form, F] = useState<any>(cfg);
  const [page, P] = useState(state?.batch?.id?"批量分析":"入库队列");
  if (!cfg || !form) return <p>读取模型配置…</p>;
  const field = (name: string) => ({
    value: form[name] ?? "",
    onChange: (e: any) => F({ ...form, [name]: e.target.value }),
  });
  const run = async (b: any) => {
    set(b.op);
    err("");
    try {
      const res = await api("ai", b);
      if (b.op === "configure") {
        F(res);
        tell("配置已保存");
      }
      if (b.op === "test") tell("连接成功 · " + res);
      if (b.op === "retry") tell("已重新排队");
      if (b.op === "admit") {
        show(null);
        tell("分析完成，已收入论文库");
      }
      if (b.op === "preview") show({ ...res, key: b.eid });
      await updated();
    } catch (e: any) {
      err(e.message);
    } finally {
      set("");
    }
  };
  const queued = state.queue.filter((x: any) => x.state === "queued").length;
  const high = papers.filter((p: any) => p.versions[0].ai?.quality);
  return (
    <>
      <div className="panel pad">
        <div className="row between wrap">
          <div>
            <small>
              当前模型 ·{" "}
              {cfg.auth === "go"
                ? "本机 OpenCode Go"
                : cfg.auth === "custom"
                  ? "独立密钥"
                  : "无密钥"}
            </small>
            <h2>{cfg.model}</h2>
          </div>
          <button className="outline" onClick={() => P("模型配置")}>
            更改模型 <ChevronRight />
          </button>
        </div>
        <div className="row wrap">
          <span className="badge">
            {cfg.enabled ? "入库前自动总结" : "自动总结已暂停"}
          </span>
          <small>
            今日后台调用 {cfg.used} / {cfg.daily} · {queued} 项待入库 ·{" "}
            {high.length} 项质量标记
          </small>
        </div>
      </div>
      <div className="tabs">
        {["入库队列", "批量分析", "高质量论文", "模型配置", "调用记录"].map((x) => (
          <button
            key={x}
            className={x === page ? "on" : ""}
            onClick={() => P(x)}
          >
            {x}
          </button>
        ))}
      </div>
      {pending && (
        <p className="row">
          <RefreshCw size={16} className="spin" />
          处理中，请稍候…
        </p>
      )}
      {error && (
        <div className="warning" role="alert">
          {error}
        </div>
      )}
      {page==="批量分析"&&<BatchPanel batch={state.batch} cfg={cfg} run={run} pending={pending} papers={papers} open={open} configure={()=>P("模型配置")}/>}
      {page === "模型配置" && (
        <form
          className="panel pad"
          onSubmit={(e) => {
            e.preventDefault();
            run({ ...form, op: "configure" });
          }}
        >
          <h3>Chat Completions 兼容接口</h3>
          <p>
            可以填写基础地址或完整的 /chat/completions 地址。支持 HTTPS 与本机
            HTTP。自动任务使用保存后的配置。
          </p>
          <div className="row wrap">
            <button
              type="button"
              className="outline"
              onClick={() =>
                F({ ...form, model, endpoint: go, auth: "go", key: "" })
              }
            >
              OpenCode Go
            </button>
            <button
              type="button"
              className="outline"
              onClick={() =>
                F({
                  ...form,
                  model,
                  endpoint: official,
                  auth: "custom",
                  key: "",
                })
              }
            >
              OpenCode Console
            </button>
          </div>
          <label>
            API 地址
            <input
              required
              {...field("endpoint")}
              onChange={(e) =>
                F({
                  ...form,
                  endpoint: e.target.value,
                  key: "",
                  auth: form.auth === "go" ? "custom" : form.auth,
                })
              }
            />
          </label>
          <div className="split">
            <label>
              模型 ID
              <input required {...field("model")} />
            </label>
            <label>
              认证方式
              <select {...field("auth")}>
                <option value="go">读取本机 OpenCode Go 凭据</option>
                <option value="custom">独立 API Key</option>
                <option value="none">无需密钥</option>
              </select>
            </label>
          </div>
          {form.auth === "custom" && (
            <label>
              API Key
              <input
                type="password"
                autoComplete="new-password"
                {...field("key")}
                placeholder={
                  cfg.stored && cfg.endpoint === form.endpoint
                    ? "已由 Windows 加密保存，留空不变"
                    : "填写新接口的密钥"
                }
              />
            </label>
          )}
          <small>
            内置凭据仅发送至官方 Go
            地址。切换地址或认证方式会移除已保存的独立密钥。
          </small>
          <h4>自动总结与质量标记</h4>
          <label className="row">
            <input
              type="checkbox"
              checked={!!form.enabled}
              onChange={(e) => F({ ...form, enabled: e.target.checked })}
            />
            自动总结新论文的公开摘要（可能消耗额度）
          </label>
          <div className="split">
            <label>
              每天后台调用上限（入库及批量）
              <input
                type="number"
                min="1"
                max="500"
                required
                {...field("daily")}
              />
            </label>
            <label>
              高质量分数线
              <input
                type="number"
                min="1"
                max="100"
                required
                {...field("threshold")}
              />
            </label>
          </div>
          <p>
            关闭自动总结仅暂停新论文，历史补评可在「批量分析」中单独暂停。手动精读、项目关联和测试连接单独消耗模型额度。高质量标记还要求创新
            ≥ 7、实验 ≥ 6，证据不足时只标候选。
          </p>
          <div className="row wrap">
            <button disabled={!!pending} className="primary">
              保存配置
            </button>
            <button
              type="button"
              className="outline"
              disabled={!!pending}
              onClick={() => run({ op: "test" })}
            >
              测试已保存的连接
            </button>
          </div>
        </form>
      )}
      {page === "入库队列" && (
        <>
          <div className="panel pad">
            <h3>先总结，再入库</h3>
            <p>
              初评成功后，论文和分析一起写入论文库。缺少摘要、调用失败或超出当日上限的版本留在这里。已有论文可在「批量分析」中补评。
            </p>
            {state.queue.some((x: any) => x.state === "failed") && (
              <button
                className="outline"
                disabled={!!pending}
                onClick={() => run({ op: "retry" })}
              >
                失败任务重新排队
              </button>
            )}
          </div>
          {preview && (
            <Preview
              value={preview}
              busy={pending}
              cancel={() => show(null)}
              submit={() =>
                run({ op: "admit", key: preview.key, token: preview.token })
              }
            />
          )}
          {!state.queue.length && (
            <div className="panel empty">
              <CheckCircle2 size={32} />
              <h3>暂无待处理论文</h3>
              <p>新检索的成果会先在这里进行分析。</p>
            </div>
          )}
          {state.queue.map((x: any) => (
            <article className="panel" key={x.key}>
              <div className="row between wrap">
                <span className="badge">{statuses[x.state]}</span>
                <small>{x.created}</small>
              </div>
              <h4>{x.title}</h4>
              <small>{x.key}</small>
              {x.error && <p className="warning">{x.error}</p>}
              {x.state !== "working" && (
                <div className="row wrap">
                  {x.state !== "missing" && (
                    <button
                      className="text"
                      disabled={!!pending}
                      onClick={() => run({ op: "admit", key: x.key })}
                    >
                      手动初评入库
                    </button>
                  )}
                  <button
                    className="text"
                    disabled={!!pending}
                    onClick={async () => {
                      let path = await pickFile();
                      if (path) {
                        await run({
                          op: "preview",
                          eid: x.key,
                          path,
                          mode: "pdf",
                          candidate: true,
                        });
                        window.scrollTo(0, 0);
                      }
                    }}
                  >
                    补充公开论文 PDF
                  </button>
                </div>
              )}
            </article>
          ))}
        </>
      )}
      {page === "高质量论文" && (
        <>
          <p>
            仅按当前版本的证据标记。候选需要进一步精读，未达到分数线的论文仍保留。
          </p>
          {!high.length && (
            <div className="panel empty">当前还没有达到质量标准的论文。</div>
          )}
          {high
            .sort(
              (a: any, b: any) =>
                b.versions[0].ai.score - a.versions[0].ai.score,
            )
            .map((x: any) => (
              <article key={x.id} className="panel">
                <span className="badge quality">
                  {x.versions[0].ai.quality} · {x.versions[0].ai.score}
                </span>
                <button className="title" onClick={() => open(x)}>
                  {x.title}
                </button>
                <p>{x.versions[0].ai.summary}</p>
              </article>
            ))}
        </>
      )}
      {page === "调用记录" && (
        <div className="panel pad">
          <h3>最近 12 次模型请求</h3>
          <p>记录请求时间、模型和用量。接口成功不代表论文已通过证据校验。</p>
          {state.usage.map((x: any) => (
            <div className="source row between wrap" key={x.id}>
              <span>
                {
                  (
                    {
                      auto: "自动初评",
                      batch: "历史补评",
                      test: "测试",
                      manual: "手动分析",
                      project: "项目关联",
                    } as any
                  )[x.purpose]
                }{" "}
                · {x.model}
              </span>
              <small>
                {x.created.replace("T", " ")} · {x.status} ·{" "}
                {x.tokens ?? "未知"} tokens
              </small>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
