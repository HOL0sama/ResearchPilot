import React, { useState as state, useEffect as effect } from "react";
import { createRoot } from "react-dom/client";
import { Center, PaperAI } from "./ai";
import {
  AudioLines,
  Radio,
  FolderOpen,
  Inbox,
  SlidersHorizontal,
  RefreshCw,
  Search,
  Plus,
  ChevronRight,
  Bookmark,
  ExternalLink,
  X,
  BookOpen,
  GitBranch,
  FileText,
  NotebookPen,
  ArrowUpRight,
  Check,
  Download,
  Trash2,
  ChevronDown,
  Settings2,
  Clock,
  ArrowLeft,
  Database,
  LoaderCircle,
  CheckCheck,
  LibraryBig,
  Filter,
  ScanText,
  Globe,
  Archive,
  PenLine,
  Sun,
  Moon,
  Sparkles,
} from "lucide-react";

declare global {
  interface Window {
    desktop: {
      setTheme(choice: "light" | "dark"): Promise<boolean>;
      chooseSource(kind: "folder" | "document"): Promise<string | undefined>;
      exportProject(id: number, ext: string, name: string): Promise<boolean>;
    };
  }
}
const empty: any = {
  papers: [],
  projects: [],
  inbox: [],
  feeds: [],
  sync: [],
  watch: [],
  pref: {},
};
const blank: any = {
  relations: [],
  entries: [],
  snapshots: [],
  sources: [],
  reading: [],
  evidence: [],
};
const types: any = {
  journal: "期刊正式版",
  conference: "会议论文",
  preprint: "预印本",
  unknown: "待核实",
  accepted: "已接收",
};
const kinds: any = {
  goal: "研究目标",
  experiment: "实验记录",
  contribution: "研究成果",
  observation: "观察与问题",
  hypothesis: "创新想法",
  decision: "研究决策",
  review: "阅读笔记",
  interpretation: "分析判断",
};
const pages = ["论文雷达", "研究项目", "收件箱", "订阅设置", "AI 研读"];
const headers = { "X-Pilot": "1" };
const diff = (w: any) =>
  /\bdiffusion\b|DDPM|DDIM|score.based|扩散模型/i.test(w.title);
const time = (s = "") => s.replace("T", " ").slice(0, 16);
const file = (s: string) => s.split(/[\\/]/).pop();
async function api(path: string, body?: any) {
  let res = await fetch(
    "/api/" + path,
    body
      ? {
          headers: { ...headers, "Content-Type": "application/json" },
          method: "POST",
          body: JSON.stringify(body),
        }
      : { headers },
  );
  if (!res.ok) {
    let e = await res.json().catch(() => ({}));
    throw Error(e.detail || "服务连接失败");
  }
  return res.json();
}
function Wave() {
  return (
    <svg
      viewBox="0 0 600 160"
      preserveAspectRatio="none"
      className="wave"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="wave">
          <stop stopColor="#58e1c0" stopOpacity="0" />
          <stop offset=".6" stopColor="#76dec9" />
          <stop offset="1" stopColor="#a8f2d4" stopOpacity=".45" />
        </linearGradient>
      </defs>
      {Array.from({ length: 44 }, (_, i) => (
        <path
          key={i}
          stroke="url(#wave)"
          fill="none"
          strokeWidth=".95"
          opacity={0.38 + Math.sin(i * 0.25) ** 2 * 0.54}
          d={Array.from({ length: 151 }, (_, j) => {
            let x = j * 4,
              y =
                61 +
                i * 2.35 +
                18 * Math.sin(x / 63 + i / 10) -
                53 * Math.exp(-(((x - 347 - i * 2) / 64) ** 2)) +
                9 * Math.sin(x / 23 - i / 14) +
                2 * Math.sin(x / 10 + i / 7);
            return (j ? "L" : "M") + x + " " + y.toFixed(1);
          }).join(" ")}
        />
      ))}
    </svg>
  );
}
function Modal({ title, children, close }: any) {
  effect(() => {
    let f = (e: KeyboardEvent) => {
      if (e.key == "Escape") close();
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);
  return (
    <div className="shade">
      <div role="dialog" className="dialog">
        <div className="row between modalhead">
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        <div className="inside">{children}</div>
      </div>
    </div>
  );
}
function Field({ label, ...props }: any) {
  return (
    <label>
      {label}
      <input {...props} />
    </label>
  );
}
function Link({ url, children }: any) {
  return /^https?:\/\//i.test(url) ? (
    <a className="btn" href={url} rel="noreferrer" target="_blank">
      {children}
      <ExternalLink />
    </a>
  ) : null;
}
function parse(form: any) {
  return Object.fromEntries(new FormData(form).entries());
}
const darkMode = window.matchMedia("(prefers-color-scheme: dark)");

function Appearance({ notify }: { notify: (message: string) => void }) {
  const [dark, setDark] = state(darkMode.matches);
  async function choose(choice: "light" | "dark") {
    try {
      if (!(await window.desktop.setTheme(choice)))
        notify("主题已切换，但无法保存偏好");
    } catch {
      notify("主题切换失败，请重新打开应用");
    }
  }
  effect(() => {
    const sync = () => setDark(darkMode.matches);
    const shortcut = (e: KeyboardEvent) => {
      if (
        e.ctrlKey &&
        e.shiftKey &&
        !e.altKey &&
        e.code === "KeyL" &&
        !e.repeat
      ) {
        e.preventDefault();
        choose(darkMode.matches ? "light" : "dark");
      }
    };
    darkMode.addEventListener("change", sync);
    window.addEventListener("keydown", shortcut);
    return () => {
      darkMode.removeEventListener("change", sync);
      window.removeEventListener("keydown", shortcut);
    };
  }, []);
  return (
    <div
      className="appearance"
      role="group"
      aria-label="外观主题"
      title="切换主题  Ctrl + Shift + L"
    >
      <button aria-pressed={!dark} onClick={() => choose("light")}>
        <Sun />
        浅色
      </button>
      <button aria-pressed={dark} onClick={() => choose("dark")}>
        <Moon />
        暗色
      </button>
    </div>
  );
}
function App() {
  const [ai, AI] = state<any>(null);
  const updateAI = async () => {
    AI(await api("ai"));
    await load();
  };
  const [d, D] = state(empty),
    [pg, P] = state(0),
    [pid, PID] = state(Number(localStorage.pid) || 0),
    [p, Proj] = state(blank);
  const [q, Q] = state(""),
    [tab, T] = state("全部"),
    [topic, Topic] = state(0),
    [sort, Sort] = state("优先"),
    [limit, Limit] = state(20);
  const [st, S] = state<any>({}),
    [m, M] = state<any>(null),
    [toast, Toast] = state(""),
    [busy, Busy] = state(false);
  const [pt, PT] = state("研究记录"),
    [pq, PQ] = state(""),
    [results, R] = state<any>(null),
    [unread, U] = state(false);
  const project = d.projects.find((x: any) => x.id === pid);
  const tell = (s: string) => {
    Toast(s);
    setTimeout(() => Toast((t) => (t === s ? "" : t)), 4300);
  };
  const close = () => M(null);
  async function load() {
    const all = await api("all");
    D(all);
    PID((old) =>
      all.projects.some((x: any) => x.id === old)
        ? old
        : all.projects[0]?.id || 0,
    );
  }
  async function refresh(id = pid, k = pq) {
    if (id) Proj(await api("project/" + id + "?q=" + encodeURIComponent(k)));
  }
  async function action(op: string, b: any = {}, msg = "", end = false) {
    Busy(true);
    try {
      let res = await api(op, b);
      if (end) close();
      if (msg) tell(msg);
      if (op === "sync") {
        const next = await api("status");
        S(next);
        R(!next.running && b.query ? next.result : null);
      }
      if (op !== "scan") {
        await load();
        await refresh();
      }
      return res;
    } catch (e: any) {
      tell(e.message);
      return null;
    } finally {
      Busy(false);
    }
  }
  effect(() => {
    updateAI().catch((e) => tell(e.message));
    let gen = -1;
    let last = "",
      running = false;
    const poll = async () => {
      try {
        let x = await api("status");
        S(x);
        if (gen !== x.aiRevision || last !== x.last || running !== x.running) {
          await updateAI();
          if (gen !== x.aiRevision && x.query)
            R((prev) => (prev === null ? prev : x.result));
          gen = x.aiRevision;
          if (!x.running && x.query && (running || last)) {
            R(x.result);
            tell("本次已入库 " + x.result.length + " 篇，待分析项见 AI 研读");
          }
        }
        last = x.last;
        running = x.running;
      } catch {
        tell("后台连接中断，请重新启动 ResearchPilot");
      }
    };
    poll();
    let t = setInterval(poll, 2500);
    return () => clearInterval(t);
  }, []);
  effect(() => {
    localStorage.pid = pid;
    Proj(blank);
    PQ("");
    refresh(pid, "");
  }, [pid]);
  effect(() => {
    Limit(20);
  }, [q, tab, topic, sort, results]);
  const nav = (i: number) => {
    P(i);
    window.scrollTo(0, 0);
  };
  const count = d.inbox.filter((i: any) => !i.read_at).length;
  const filtered = d.papers
    .filter((x: any) => {
      let v = x.versions[0];
      return (
        (!topic ||
          x.tags.includes(topic) ||
          (topic === -1 && !x.tags.length)) &&
        (!results || results.includes(x.id)) &&
        (tab === "全部" ||
          (tab === "已收藏" && x.fav) ||
          (tab === "高质量" && v.ai?.quality) ||
          (tab === "扩散模型" && diff(x)) ||
          (tab === "预印本" && v.kind === "preprint") ||
          (tab === "正式发表" && ["journal", "conference"].includes(v.kind)) ||
          (tab === "待核重" &&
            x.versions.some((e: any) => e.status === "review"))) &&
        (
          x.title +
          " " +
          x.versions
            .map((e: any) =>
              [e.venue, e.authors.join(" "), e.edition_key, e.abstract].join(
                " ",
              ),
            )
            .join(" ")
        )
          .toLowerCase()
          .includes(q.toLowerCase())
      );
    })
    .sort((a: any, b: any) =>
      sort === "优先"
        ? (Number(!!b.tags.length) - Number(!!a.tags.length)) * 2 +
          Number(diff(b)) -
          Number(diff(a))
        : sort === "质量"
          ? (b.versions[0].ai?.score ?? -1) - (a.versions[0].ai?.score ?? -1)
          : 0,
    );
  const open = (x: any, eid?:number) => M({ type: "paper", id: x.id, v: eid??x.versions[0].id });
  const batch=ai?.batch;
  const paper = d.papers.find((x: any) => x.id === m?.id);
  const version = paper?.versions.find((x: any) => x.id === m?.v);
  const fav = (x: any) => (
    <button
      className={x.fav ? "teal" : ""}
      title={x.fav ? "取消收藏" : "收藏论文"}
      onClick={() => action("paper", { id: x.id, fav: !x.fav })}
    >
      <Bookmark fill={x.fav ? "currentColor" : "none"} />
    </button>
  );
  const unreadBtn = (
    <button
      className="outline"
      onClick={() => action("inbox", {}, "已全部标记为已读")}
    >
      <CheckCheck />
      全部已读
    </button>
  );
  const sync = (
    <button
      disabled={st.running || busy}
      className="primary"
      onClick={() => action("sync")}
    >
      <RefreshCw className={st.running ? "spin" : ""} />
      {st.running ? "同步中" : "立即同步"}
    </button>
  );
  const form = (fn: any) => (e: any) => {
    e.preventDefault();
    fn(parse(e.currentTarget), e.currentTarget);
  };
  const newProject = () => M({ type: "project" });
  const newNote = (v: any = {}) => M({ type: "note", ...v });
  const scan = async (v: any) => {
    let res = await action("scan", { pid, ...v });
    if (res)
      M({
        type: "capture",
        ...res,
        selected: res.items.map((i: any) => i.checked),
      });
  };
  const see = async (s: any, id = 0) => {
    try {
      M({ type: "snapshot", s, items: await api("snapshot/" + s.id), id });
    } catch (e: any) {
      tell(e.message);
    }
  };
  const exp = async (ext: string) => {
    try {
      if (await window.desktop.exportProject(pid, ext, project.name)) {
        close();
        tell("项目资料已导出");
      }
    } catch {
      tell("未能保存文件，请检查位置和写入权限");
    }
  };
  const pick = async (kind: "folder" | "document") => {
    try {
      const path = await window.desktop.chooseSource(kind);
      if (path) M({ ...m, path });
    } catch {
      tell("无法打开选择窗口，请手动输入完整路径");
    }
  };
  const statusBox = (
    <div className="panel pad">
      <div className="row between">
        <h3>数据源状态</h3>
        <button title="同步详情" onClick={() => nav(3)}>
          <ArrowUpRight />
        </button>
      </div>
      {["Crossref", "OpenAlex", "arXiv"].map((s) => {
        let group = d.sync.filter((x: any) => x.key.startsWith(s));
        let err = group.some((x: any) => x.error);
        return (
          <div className="row between source" key={s}>
            <span>{s}</span>
            <small>
              <i
                className={
                  "dot " + (err ? "orange" : !group.length ? "gray" : "")
                }
              />
              {err ? "部分失败" : group.length ? "已连接" : "等待同步"}
            </small>
          </div>
        );
      })}
      <div className="sub light">
        {st.running
          ? st.current
          : "最近检查 " +
            (time(
              d.sync
                .map((s: any) => s.checked)
                .sort()
                .pop(),
            ) || "暂无")}
      </div>
    </div>
  );
  const side = (
    <aside>
      <div className="panel pad">
        <div className="row between">
          <h3>订阅方向</h3>
          <button title="新增订阅" onClick={() => nav(3)}>
            <Plus />
          </button>
        </div>
        {[
          { id: 0, name: "全部方向" },
          ...d.feeds,
          { id: -1, name: "其他论文" },
        ].map((x: any) => (
          <button
            className={"feed " + (topic === x.id ? "selected" : "")}
            key={x.id}
            onClick={() => {
              Topic(x.id);
              R(null);
            }}
          >
            <b />
            {x.name}
            <span>
              {
                d.papers.filter(
                  (w: any) =>
                    !x.id ||
                    w.tags.includes(x.id) ||
                    (x.id === -1 && !w.tags.length),
                ).length
              }
            </span>
          </button>
        ))}
      </div>
      {statusBox}
      <div className="panel pad">
        <h3>本周收件箱</h3>
        <p>
          {d.pending} 篇候选待汇总 · {count} 条未读
        </p>
        <button className="text" onClick={() => nav(2)}>
          查看消息 <ChevronRight />
        </button>
      </div>
    </aside>
  );
  return (
    <>
      <div className="sidebar">
        <div className="brand">
          <i>
            <AudioLines />
          </i>
          ResearchPilot
        </div>
        <div className="navlabel">工作空间</div>
        <nav>
          {[Radio, FolderOpen, Inbox, SlidersHorizontal, Sparkles].map(
            (Icon, i) => (
              <button
                key={i}
                className={pg === i ? "active" : ""}
                onClick={() => nav(i)}
              >
                <Icon />
                {pages[i]}
                {i === 2 && count > 0 ? <em>{count}</em> : null}
                {i === 4 && ai?.queue.length > 0 ? (
                  <em>{ai.queue.length}</em>
                ) : null}
              </button>
            ),
          )}
        </nav>
        {pg!==4 && batch?.id && batch.state!=="finished" &&
          <button className="batchHint" onClick={()=>nav(4)} title="查看批量分析进度">
            <span>{batch.state==="paused"?"补评已暂停":batch.waiting?"等待明日额度":"批量分析中"}</span>
            <b>{batch.items.length-batch.counts.working-batch.counts.queued} / {batch.items.length}</b>
          </button>
        }
        <div className="projectlist">
          <div className="row between navlabel">
            我的项目
            <button title="新建项目" onClick={newProject}>
              <Plus />
            </button>
          </div>
          {d.projects.map((x: any) => (
            <button
              key={x.id}
              onClick={() => {
                PID(x.id);
                nav(1);
                PT("研究记录");
              }}
            >
              <i />
              {x.name}
            </button>
          ))}
          {!d.projects.length && (
            <button onClick={newProject}>
              <Plus />
              创建第一个项目
            </button>
          )}
        </div>
        <Appearance notify={tell} />
        <div className="footer">
          <Database />
          本机存储 <span>桌面版 v0.5</span>
        </div>
      </div>
      <main>
        <header className="row between">
          <h1>{pages[pg]}</h1>
          <div className="row">
            {pg === 0 && (
              <>
                <button
                  className="outline"
                  disabled={st.running}
                  onClick={() => M({ type: "online" })}
                >
                  <Globe />
                  在线检索
                </button>
                {sync}
              </>
            )}
            {pg === 1 && (
              <button className="primary" onClick={newProject}>
                <Plus />
                新建项目
              </button>
            )}
            {pg === 2 && unreadBtn}
            {pg === 3 && sync}
          </div>
        </header>
        {st.errors?.length > 0 && (
          <details className="warning">
            <summary>{st.errors.length} 项检索异常，展开查看详情</summary>
            {st.errors.map((e: string, i: number) => (
              <p key={i}>{e}</p>
            ))}
          </details>
        )}
        {pg === 4 && ai && (
          <Center
            state={ai}
            api={api}
            updated={updateAI}
            tell={tell}
            papers={d.papers}
            open={open}
          />
        )}
        {pg === 0 && (
          <>
            <div className="hero">
              <Wave />
              <div>
                <div className="heroLabel">
                  <span />
                  勘探地震 &nbsp; / &nbsp; AI 研究追踪
                </div>
                <div className="stats">
                  {[
                    [d.papers.length, "收录论文"],
                    [d.papers.filter(diff).length, "扩散模型相关"],
                    [d.papers.filter((x: any) => x.fav).length, "我的收藏"],
                  ].map(([n, l]) => (
                    <div key={l}>
                      <strong>{n}</strong>
                      <small>{l}</small>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="grid">
              <div className="paperlist">
                {!!ai?.queue.length && (
                  <button className="panel queueHint" onClick={() => nav(4)}>
                    <Sparkles /> {ai.queue.length} 个版本等待入库 · 查看 AI
                    分析进度 <ChevronRight />
                  </button>
                )}
                <div className="search">
                  <Search />
                  <input
                    value={q}
                    onChange={(e) => Q(e.target.value)}
                    placeholder="搜索库内标题、摘要、作者、期刊或 DOI"
                  />
                  {q && (
                    <button onClick={() => Q("")}>
                      <X />
                    </button>
                  )}
                </div>
                <div className="tabs">
                  {[
                    "全部",
                    "高质量",
                    "扩散模型",
                    "正式发表",
                    "预印本",
                    "已收藏",
                    "待核重",
                  ].map((x) => (
                    <button
                      key={x}
                      className={x === tab ? "on" : ""}
                      onClick={() => T(x)}
                    >
                      {x}
                    </button>
                  ))}
                </div>
                <div className="row between summary">
                  <small>
                    共 {filtered.length} 篇
                    {results && (
                      <button className="text" onClick={() => R(null)}>
                        退出本次检索 <X />
                      </button>
                    )}
                  </small>
                  <select
                    aria-label="排序"
                    value={sort}
                    onChange={(e) => Sort(e.target.value)}
                  >
                    <option value="优先">扩散模型优先</option>
                    <option value="质量">AI 评分优先</option>
                    <option value="日期">最近发表优先</option>
                  </select>
                </div>
                {filtered.slice(0, limit).map((x: any) => {
                  let v = x.versions[0];
                  return (
                    <article className="panel" key={x.id}>
                      <div className="row between">
                        <div className="row wrap">
                          <span className={"badge " + v.kind}>
                            {types[v.kind]}
                          </span>
                          {x.tags.map((id: number) => (
                            <span className="topic" key={id}>
                              {d.feeds
                                .find((f: any) => f.id === id)
                                ?.name.replace(/地震数据|地震信号/g, "")}
                            </span>
                          ))}
                          {x.state !== "未读" && <small>{x.state}</small>}
                          {v.ai && (
                            <span
                              className={
                                v.ai.quality ? "badge quality" : "topic"
                              }
                            >
                              {v.ai.quality || v.ai.level} · {v.ai.score} 分
                            </span>
                          )}
                        </div>
                        {fav(x)}
                      </div>
                      <button className="title" onClick={() => open(x)}>
                        {x.title}
                      </button>
                      {v.ai && <p className="shortReview">{v.ai.summary}</p>}
                      <div className="byline">
                        {v.authors.slice(0, 4).join(", ")}
                        {v.authors.length > 4 ? " 等" : ""}
                      </div>
                      <div className="row between bottom">
                        <div>
                          <b>{v.venue || v.provider}</b> <span>·</span>{" "}
                          {v.public_date || "日期待核"}
                          {x.versions.length > 1
                            ? " · " + x.versions.length + " 个版本"
                            : ""}
                        </div>
                        <button className="text" onClick={() => open(x)}>
                          AI 精读
                          <ChevronRight />
                        </button>
                      </div>
                    </article>
                  );
                })}
                {!filtered.length && (
                  <div className="panel empty">
                    {st.running
                      ? "正在连接论文来源…"
                      : "没有匹配的论文，请切换筛选条件或在线检索。"}
                  </div>
                )}
                {limit < filtered.length && (
                  <button
                    className="outline wide"
                    onClick={() => Limit(limit + 30)}
                  >
                    加载更多
                  </button>
                )}
              </div>
              {side}
            </div>
          </>
        )}

        {pg === 1 &&
          (!project ? (
            <div className="panel empty">
              <FolderOpen size={40} />
              <h2>建立你的研究档案</h2>
              <p>关联本地仓库与文档，记录实验、想法和阅读笔记。</p>
              <button className="primary" onClick={newProject}>
                创建项目
              </button>
            </div>
          ) : (
            <>
              <div className="panel pad">
                <div className="row between wrap">
                  <div className="row">
                    <select value={pid} onChange={(e) => PID(+e.target.value)}>
                      {d.projects.map((x: any) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                    <button
                      title="项目设置"
                      onClick={() => M({ type: "project", edit: true })}
                    >
                      <Settings2 />
                    </button>
                  </div>
                  <div className="row wrap">
                    <button
                      className="outline"
                      onClick={() => M({ type: "export" })}
                    >
                      <Download />
                      导出
                    </button>
                    <button
                      className="outline"
                      onClick={() => M({ type: "scan", mode: "git" })}
                    >
                      <Plus />
                      导入资料
                    </button>
                    <button className="primary" onClick={() => newNote()}>
                      <PenLine />
                      写记录
                    </button>
                  </div>
                </div>
                <p className="pre">
                  {project.goal ||
                    "在项目设置中补充当前方向、研究问题和已知限制。"}
                </p>
              </div>
              <div className="grid">
                <div className="paperlist">
                  <form
                    className="search"
                    onSubmit={form(({ key }: any) => {
                      PQ(key);
                      refresh(pid, key);
                    })}
                  >
                    <Search />
                    <input
                      key={pid}
                      name="key"
                      placeholder="搜索研究记录与资料全文，按回车检索"
                    />
                    <button>搜索</button>
                  </form>
                  {pq && (
                    <button
                      className="text"
                      onClick={() => {
                        PQ("");
                        refresh(pid, "");
                      }}
                    >
                      正在检索「{pq}」 清除
                      <X />
                    </button>
                  )}
                  <div className="tabs">
                    {["研究记录", "资料快照", "阅读历史", "关联分析"].map(
                      (x) => (
                        <button
                          key={x}
                          className={x === pt ? "on" : ""}
                          onClick={() => PT(x)}
                        >
                          {x}
                        </button>
                      ),
                    )}
                  </div>
                  {pt === "研究记录" && (
                    <>
                      {p.entries.map((e: any, i: number) => {
                        const older = p.entries
                          .slice(0, i)
                          .some((a: any) => a.identity_key === e.identity_key);
                        return (
                          <div
                            className={"panel pad " + (older ? "older" : "")}
                            key={e.id}
                          >
                            <div className="row between">
                              <span className="badge">
                                {kinds[e.kind]} · {older ? "旧版" : e.state} v
                                {e.revision}
                              </span>
                              <small>{time(e.created_at)}</small>
                            </div>
                            <p className="pre">{e.payload}</p>
                            <div className="row between">
                              {e.evidence_id ? (
                                <button
                                  className="text"
                                  onClick={async () => {
                                    let data = await api(
                                      "project/" + pid + "?export=json",
                                    )
                                      .then((x: any) => x)
                                      .catch(() => null);
                                    let ev = data?.evidence.find(
                                      (z: any) => z.id === e.evidence_id,
                                    );
                                    if (ev)
                                      see(
                                        data.snapshots.find(
                                          (x: any) => x.id === ev.snapshot_id,
                                        ),
                                        ev.id,
                                      );
                                  }}
                                >
                                  查看来源 #{e.evidence_id}
                                </button>
                              ) : (
                                <small>手动记录</small>
                              )}
                              {!older && (
                                <button
                                  className="text"
                                  onClick={() => newNote(e)}
                                >
                                  修订 / 确认
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {!p.entries.length && (
                        <div className="panel empty">
                          暂无研究记录。可以从一条实验观察开始。
                        </div>
                      )}
                    </>
                  )}
                  {pt === "资料快照" && (
                    <>
                      {p.snapshots.map((s: any) => (
                        <div className="panel pad" key={s.id}>
                          <div className="row between">
                            <span className="badge">{s.source_kind}</span>
                            <small>{s.revision.slice(0, 12)}</small>
                          </div>
                          <button className="title" onClick={() => see(s)}>
                            {s.source_kind === "提交"
                              ? s.preview
                              : file(s.locator)}
                          </button>
                          <small>{s.locator}</small>
                          <p className="pre">
                            {s.source_kind !== "提交" && s.preview}
                          </p>
                          {p.evidence
                            .filter((e: any) => e.snapshot_id === s.id)
                            .map((e: any) => (
                              <button
                                className="text"
                                key={e.id}
                                onClick={() => see(s, e.id)}
                              >
                                {e.anchor} · {e.excerpt}
                              </button>
                            ))}
                        </div>
                      ))}
                      {!p.snapshots.length && (
                        <div className="panel empty">
                          暂无匹配的资料。请导入 Git 仓库、PDF 或 Markdown。
                        </div>
                      )}
                    </>
                  )}
                  {pt === "关联分析" && (
                    <>
                      {p.relations.map((r: any) => (
                        <div className="panel pad" key={r.id}>
                          <small>
                            {r.model} · {time(r.created)}
                          </small>
                          <button
                            className="title"
                            onClick={() =>
                              M({
                                type: "paper",
                                id: r.work_id,
                                v: r.edition_id,
                              })
                            }
                          >
                            {r.title}
                          </button>
                          <p>{r.data.connection}</p>
                          <h4>风险与限制</h4>
                          <p>{r.data.conflicts}</p>
                          <h4>下一步实验</h4>
                          <p>{r.data.experiment}</p>
                          <button
                            className="text"
                            onClick={() =>
                              newNote({
                                kind: "experiment",
                                state: "草稿",
                                payload: r.title + "\n" + r.data.experiment,
                              })
                            }
                          >
                            转为实验草稿
                          </button>
                        </div>
                      ))}
                      {!p.relations.length && (
                        <div className="panel empty">
                          在论文详情中完成 AI 精读后，选择项目证据进行关联分析。
                        </div>
                      )}
                    </>
                  )}
                  {pt === "阅读历史" && (
                    <>
                      {p.reading.map((r: any) => (
                        <div className="panel pad" key={r.id}>
                          <small>
                            {r.action} · {time(r.created_at)} · {r.edition_key}
                          </small>
                          <button
                            className="title"
                            onClick={() =>
                              M({
                                type: "paper",
                                id: r.work_id,
                                v: r.edition_id,
                              })
                            }
                          >
                            {r.title}
                          </button>
                          <p className="pre">{r.note}</p>
                        </div>
                      ))}
                      {!p.reading.length && (
                        <div className="panel empty">
                          在论文详情中把阅读笔记保存到此项目。
                        </div>
                      )}
                    </>
                  )}
                </div>
                <aside>
                  <div className="panel pad">
                    <h3>资料来源</h3>
                    <small>启动时及每 15 分钟检查，手动确认后保存。</small>
                    {p.sources.map((s: any) => (
                      <div className="sourceBlock" key={s.id}>
                        <b>
                          {s.mode === "git" ? "Git · " + s.branch : "本地文档"}
                        </b>
                        <p>{s.path}</p>
                        <small>{time(s.updated)}</small>
                        <small className="block teal">
                          {st.changes?.[s.id]}
                        </small>
                        <div className="row between">
                          <button
                            className="text"
                            disabled={busy}
                            onClick={() =>
                              scan({
                                path: s.path,
                                mode: s.mode,
                                branch: s.branch,
                                limit: s.depth,
                              })
                            }
                          >
                            <RefreshCw />
                            重新扫描
                          </button>
                          <button
                            title="解除关联，保留快照"
                            onClick={() =>
                              confirm("解除来源关联？已有快照继续保留。") &&
                              action("detach", { pid, id: s.id })
                            }
                          >
                            <Trash2 />
                          </button>
                        </div>
                      </div>
                    ))}
                    {!p.sources.length && <p>尚未关联本地资料</p>}
                  </div>
                  <div className="panel pad">
                    <h3>分析权限</h3>
                    <p>
                      {project.cloud_mode === "local"
                        ? "仅限本机。可在项目设置中启用关联分析。"
                        : "在论文详情中选择材料并逐次确认发送。"}
                    </p>
                  </div>
                </aside>
              </div>
            </>
          ))}
        {pg === 2 && (
          <>
            <div className="panel pad row between wrap">
              <div>
                <h3>每周候选汇总</h3>
                <p>
                  周{"一二三四五六日"[d.pref.weekday]} {d.pref.hour}:00 · 最多{" "}
                  {d.pref.size} 篇 · {d.pending} 篇待汇总
                </p>
              </div>
              <button
                className="outline"
                disabled={!d.pending}
                onClick={() => action("digest", {}, "已生成汇总")}
              >
                现在生成
              </button>
            </div>
            <div className="tabs">
              <button className={!unread ? "on" : ""} onClick={() => U(false)}>
                全部消息
              </button>
              <button className={unread ? "on" : ""} onClick={() => U(true)}>
                未读 {count}
              </button>
            </div>
            {d.inbox
              .filter((i: any) => !unread || !i.read_at)
              .map((i: any) => {
                let w = d.papers.find((w: any) => w.id === i.work_id);
                return (
                  <div key={i.id} className="panel pad">
                    <small>
                      {!i.read_at && <i className="dot" />}
                      {i.route === "priority" ? "重点提醒" : "每周汇总"} ·{" "}
                      {time(i.visible_at)}
                    </small>
                    <button
                      className="title"
                      onClick={() => {
                        action("inbox", { id: i.id });
                        open(w);
                      }}
                    >
                      {w?.title}
                    </button>
                    <p>{JSON.parse(i.reasons).join(" · ")}</p>
                  </div>
                );
              })}
            {!d.inbox.filter((i: any) => !unread || !i.read_at).length && (
              <div className="panel empty">
                <Inbox size={36} />
                <h3>暂无{unread ? "未读" : ""}消息</h3>
                <p>新增重点动态与每周候选会在这里显示。历史回填默认静默。</p>
                <button className="text" onClick={() => nav(3)}>
                  设置关注作者和期刊 <ChevronRight />
                </button>
              </div>
            )}
          </>
        )}
        {pg === 3 && (
          <>
            <div className="split">
              <div className="panel pad">
                <h3>方向订阅</h3>
                <p>新增方向使用英文标题关键词，以空格分隔。</p>
                {d.feeds.map((x: any) => (
                  <div className="row between source" key={x.id}>
                    <div>
                      {x.name}
                      <small className="block">{x.query}</small>
                    </div>
                    <button
                      className={"toggle " + (x.enabled ? "enabled" : "")}
                      role="switch"
                      aria-label={x.name}
                      aria-checked={!!x.enabled}
                      onClick={() => action("feed", { id: x.id })}
                    >
                      <i />
                    </button>
                  </div>
                ))}
                <form
                  onSubmit={form(async (b: any, f: any) => {
                    if (await action("feed", b, "已添加订阅")) f.reset();
                  })}
                >
                  <Field label="方向名称" name="name" required />
                  <Field
                    label="检索词"
                    name="query"
                    required
                    placeholder="seismic inversion"
                  />
                  <button className="outline">
                    <Plus />
                    添加方向
                  </button>
                </form>
              </div>
              <div className="panel pad">
                <h3>重点关注</h3>
                <p>
                  已订阅方向中命中姓名或期刊名时优先提醒。建议用 ORCID 或 ISSN
                  避免重名。
                </p>
                {d.watch.map((x: any) => (
                  <div key={x.id} className="row between source">
                    <span>
                      {x.kind === "author" ? "作者" : "期刊"} · {x.term}
                    </span>
                    <button onClick={() => action("watch", { id: x.id })}>
                      <Trash2 />
                    </button>
                  </div>
                ))}
                <form
                  onSubmit={form(async (b: any, f: any) => {
                    if (await action("watch", b, "已添加关注")) f.reset();
                  })}
                >
                  <label>
                    类型
                    <select name="kind">
                      <option value="author">作者</option>
                      <option value="venue">期刊</option>
                    </select>
                  </label>
                  <Field label="姓名、刊名或标识" name="term" required />
                  <button className="outline">
                    <Plus />
                    添加关注
                  </button>
                </form>
              </div>
            </div>
            <div className="panel pad">
              <h3>同步与周报</h3>
              <p>后台运行时按本机时间执行。恢复运行后从上次检查区间补查。</p>
              <form
                className="row wrap"
                key={d.pref.id}
                onSubmit={form((b: any) => action("pref", b, "设置已保存"))}
              >
                {["period", "priority", "weekday", "hour", "size"].map(
                  (k, i) => (
                    <label key={k}>
                      {
                        [
                          "常规间隔（小时）",
                          "有重点关注时（小时）",
                          "汇总日期",
                          "汇总时间（整点）",
                          "最多篇数",
                        ][i]
                      }
                      {i === 2 ? (
                        <select name={k} defaultValue={d.pref[k]}>
                          {Array.from("一二三四五六日").map((a, i) => (
                            <option key={i} value={i}>
                              周{a}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="number"
                          min={i === 3 ? 0 : 1}
                          max={i === 3 ? 23 : i === 4 ? 50 : 168}
                          required
                          name={k}
                          defaultValue={d.pref[k]}
                        />
                      )}
                    </label>
                  ),
                )}
                <button className="primary">保存设置</button>
              </form>
            </div>
            {!!d.archived?.length && (
              <div className="panel pad">
                <h3>已归档项目</h3>
                {d.archived.map((a: any) => (
                  <div key={a.id} className="row between">
                    <span>{a.name}</span>
                    <button
                      className="text"
                      onClick={() =>
                        action(
                          "archive",
                          { pid: a.id, archived: false },
                          "项目已恢复",
                        )
                      }
                    >
                      恢复项目
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="panel pad">
              <h3>来源检查记录</h3>
              <p>
                首次按相关性回填。增量结果受数据源收录延迟、排序与配额影响。
              </p>
              {d.sync.map((s: any) => (
                <div className="source" key={s.key}>
                  <div className="row between wrap">
                    <b>{s.key}</b>
                    <small>
                      {time(s.checked)} · {s.total} 条命中 ·{" "}
                      {s.error ? "失败" : s.cursor ? "继续分页" : "完成"}
                    </small>
                  </div>
                  <small>
                    {s.start} 至 {s.stop}　下次检查 {time(s.next_at)}
                  </small>
                  {s.error && <p>{s.error}</p>}
                </div>
              ))}
              <p>本地数据位置　{d.home}</p>
            </div>
          </>
        )}
      </main>

      {m?.type === "paper" && version && (
        <Modal title="论文详情" close={close}>
          <div className="row between">
            <span className="badge">{types[version.kind]}</span>
            {fav(paper)}
          </div>
          <h2>{paper.title}</h2>
          <p>{version.authors.join(", ")}</p>
          <p>
            {version.venue} · {version.public_date}
          </p>
          <div className="row wrap">
            <Link url={version.url}>原文页面</Link>
            <Link url={version.pdf}>全文 PDF</Link>
          </div>
          <h4>版本与来源</h4>
          {paper.versions.map((v: any) => (
            <button
              key={v.id}
              className={"version " + (version.id === v.id ? "selected" : "")}
              onClick={() => M({ ...m, v: v.id })}
            >
              <span>
                {types[v.kind]} · {v.public_date} · {v.provider}
                <small className="block">{v.edition_key}</small>
              </span>
              {v.id === version.id && <Check />}
            </button>
          ))}
          <details>
            <summary>核对重复版本</summary>
            <p>
              仅将同一成果的不同版本关联。合并保留两边的阅读历史，无法直接撤销。
            </p>
            <form
              onSubmit={form(
                (b: any) =>
                  confirm("确认将此记录并入所选成果？") &&
                  action("merge", { id: m.id, keep: +b.keep }, "已合并", true),
              )}
            >
              <select name="keep" required defaultValue="">
                <option disabled value="">
                  选择要保留的成果
                </option>
                {d.papers
                  .filter((x: any) => x.id !== m.id)
                  .map((x: any) => (
                    <option key={x.id} value={x.id}>
                      {x.title}
                    </option>
                  ))}
              </select>
              <button className="outline">合并版本</button>
              {version.status === "review" && (
                <button
                  type="button"
                  onClick={() =>
                    action("distinct", { id: m.id }, "已标记为独立成果")
                  }
                >
                  这是独立成果
                </button>
              )}
            </form>
          </details>
          <h4>摘要</h4>
          <p>{version.abstract || "来源未提供摘要，请查看原文。"}</p>
          <PaperAI
            key={version.id}
            api={api}
            version={version}
            settings={ai?.settings}
            projects={d.projects}
            pid={pid}
            tell={tell}
            updated={async () => {
              await updateAI();
              await refresh();
            }}
          />
          <h4>阅读记录</h4>
          <form
            key={version.id}
            onSubmit={form((b: any) =>
              action(
                "paper",
                { ...b, pid: +b.pid, id: m.id, edition: version.id },
                "已保存阅读状态",
                true,
              ),
            )}
          >
            <label>
              阅读进度
              <select name="state" defaultValue={paper.state}>
                {["未读", "待读", "在读", "已读", "已复现", "忽略"].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            {project ? (
              <>
                <label>
                  关联项目
                  <select name="pid" defaultValue={pid}>
                    {d.projects.map((x: any) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  批注与可借鉴之处
                  <textarea name="note" />
                </label>
              </>
            ) : (
              <p>先创建研究项目即可添加版本批注。当前仅保存阅读进度。</p>
            )}
            <button className="primary">保存阅读记录</button>
          </form>
        </Modal>
      )}
      {m?.type === "online" && (
        <Modal title="在线检索公开论文" close={close}>
          <form
            onSubmit={form(async (b: any) => {
              if (await action("sync", b, "正在检索公开来源", true)) {
                T("全部");
                Topic(0);
                Q("");
              }
            })}
          >
            <Field
              label="英文关键词、DOI 或 arXiv:编号"
              name="query"
              required
              placeholder="seismic diffusion"
            />
            <p>
              关键词发往公开来源，新论文先进入 AI
              研读队列，总结成功再入库。请勿输入未公开材料。
            </p>
            <button className="primary" disabled={busy}>
              开始检索
            </button>
          </form>
        </Modal>
      )}
      {m?.type === "project" && (
        <Modal title={m.edit ? "项目设置" : "新建研究项目"} close={close}>
          <form
            onSubmit={form(async (b: any) => {
              let res = await action(
                "project",
                { ...b, pid: m.edit ? pid : 0 },
                "项目已保存",
                true,
              );
              if (res && !m.edit) {
                PID(res);
                nav(1);
                PT("研究记录");
              }
            })}
          >
            <Field
              label="项目名称"
              name="name"
              required
              defaultValue={m.edit ? project.name : ""}
              placeholder="例如：扩散模型地震拓频"
            />
            <label>
              研究方向与当前难点
              <textarea name="goal" defaultValue={m.edit ? project.goal : ""} />
            </label>
            {m.edit && (
              <label>
                项目关联分析权限
                <select name="cloud_mode" defaultValue={project.cloud_mode}>
                  <option value="local">仅本机</option>
                  <option value="review">逐次确认</option>
                  <option value="scoped">
                    仅项目目标与已确认记录，逐次确认
                  </option>
                </select>
              </label>
            )}
            <button className="primary" disabled={busy}>
              保存项目
            </button>
          </form>
          {m.edit && (
            <button
              className="text"
              onClick={() =>
                confirm("归档后会暂停本地资料检查，项目可在订阅设置中恢复。") &&
                action("archive", { pid, archived: true }, "项目已归档", true)
              }
            >
              <Archive />
              归档项目
            </button>
          )}
        </Modal>
      )}
      {m?.type === "export" && (
        <Modal title="导出项目资料" close={close}>
          <p>包含本地资料片段、历史修订与阅读笔记。请妥善保存。</p>
          <div className="row">
            {["md", "json"].map((a) => (
              <button className="outline" key={a} onClick={() => exp(a)}>
                <Download />
                {a === "md" ? "Markdown" : "JSON"}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {m?.type === "note" && (
        <Modal title={m.id ? "修订研究记录" : "新增研究记录"} close={close}>
          <form
            onSubmit={form(async (b: any) => {
              if (
                await action(
                  "entry",
                  { ...b, pid, id: m.id, evidence_id: m.evidence_id },
                  "已保存记录",
                  true,
                )
              ) {
                PT("研究记录");
                PQ("");
                refresh(pid, "");
              }
            })}
          >
            <label>
              记录类型
              <select
                name="kind"
                disabled={!!m.id}
                defaultValue={m.kind || "experiment"}
              >
                {Object.keys(kinds).map((k) => (
                  <option key={k} value={k}>
                    {kinds[k]}
                  </option>
                ))}
              </select>
            </label>
            {m.evidence_id && <small>已关联来源片段 #{m.evidence_id}</small>}
            <label>
              内容
              <textarea
                required
                name="payload"
                defaultValue={m.payload}
                placeholder="记录实验条件、结果、疑问和下一步验证计划…"
                rows={7}
              />
            </label>
            <label>
              状态
              <select name="state" defaultValue={m.state || "已确认"}>
                <option>草稿</option>
                <option>已确认</option>
                <option>已否决</option>
              </select>
            </label>
            <button className="primary" disabled={busy}>
              保存记录
            </button>
          </form>
        </Modal>
      )}
      {m?.type === "scan" && (
        <Modal title="导入本地资料" close={close}>
          <form onSubmit={form(scan)}>
            <label>
              资料类型
              <select
                name="mode"
                value={m.mode}
                onChange={(e) => M({ ...m, mode: e.target.value, path: "" })}
              >
                <option value="git">Git 仓库</option>
                <option value="docs">PDF / Markdown 文件或文件夹</option>
              </select>
            </label>
            <div className="row wrap">
              <button
                type="button"
                className="outline"
                onClick={() => pick("folder")}
              >
                <FolderOpen />
                {m.mode === "git" ? "选择仓库目录" : "选择文件夹"}
              </button>
              {m.mode === "docs" && (
                <button
                  type="button"
                  className="outline"
                  onClick={() => pick("document")}
                >
                  <FileText />
                  选择文档
                </button>
              )}
            </div>
            <Field
              label="完整路径"
              name="path"
              value={m.path || ""}
              onChange={(e: any) => M({ ...m, path: e.target.value })}
              required
              placeholder="点击上方选择，或粘贴完整路径"
            />
            {m.mode === "git" && (
              <>
                <Field
                  label="本地分支（HEAD 包含工作区预览）"
                  name="branch"
                  defaultValue="HEAD"
                />
                <Field
                  label="最近提交数"
                  name="limit"
                  defaultValue="30"
                  type="number"
                  min={1}
                  max={200}
                />
              </>
            )}
            <p>
              只读扫描。保存前请检查预览，取消勾选不需要纳入项目的材料。仓库内文档请通过
              Git 导入。
            </p>
            <button className="primary" disabled={busy}>
              {busy ? "正在扫描…" : "预览资料"}
            </button>
          </form>
        </Modal>
      )}
      {m?.type === "capture" && (
        <Modal title="确认导入范围" close={close}>
          <p>
            发现 {m.items.length} 项新资料。未提交的变化默认不选，预览最多显示前
            6000 字。
          </p>
          {m.warnings.map((a: string, i: number) => (
            <p key={i} className="warning">
              {a}
            </p>
          ))}
          <button
            className="text"
            onClick={() => M({ ...m, selected: m.items.map(() => false) })}
          >
            全部取消
          </button>
          {m.items.map((x: any, i: number) => (
            <div className="source" key={i}>
              <label className="row">
                <input
                  type="checkbox"
                  checked={m.selected[i]}
                  onChange={() =>
                    M({
                      ...m,
                      selected: m.selected.map((b: boolean, j: number) =>
                        i === j ? !b : b,
                      ),
                    })
                  }
                />
                <span>
                  {x.kind} · {file(x.loc)} · {x.title || x.rev.slice(0, 12)}
                </span>
              </label>
              <details>
                <summary>查看快照</summary>
                <pre>{x.preview}</pre>
              </details>
            </div>
          ))}
          <button
            className="primary sticky"
            disabled={busy}
            onClick={async () => {
              let n = await action(
                "capture",
                {
                  pid,
                  token: m.token,
                  selected: m.selected.flatMap((v: boolean, i: number) =>
                    v ? [i] : [],
                  ),
                },
                "",
                true,
              );
              if (n !== null) {
                tell("已关联来源，保存 " + n + " 项资料");
                PT("资料快照");
                PQ("");
                refresh(pid, "");
              }
            }}
          >
            关联并保存 {m.selected.filter(Boolean).length} 项
          </button>
        </Modal>
      )}
      {m?.type === "snapshot" && (
        <Modal title={"资料快照 · " + m.s.source_kind} close={close}>
          <p>
            {m.s.locator}
            <br />
            {m.s.revision}
          </p>
          {m.items.map((i: any) => (
            <details
              key={i.id}
              open={m.id ? m.id === i.id : m.items.length < 4}
            >
              <summary>
                {i.anchor}　#{i.id}
              </summary>
              <button
                className="text"
                onClick={() => newNote({ evidence_id: i.id })}
              >
                基于此片段写记录
              </button>
              <pre>{i.excerpt}</pre>
            </details>
          ))}
        </Modal>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
