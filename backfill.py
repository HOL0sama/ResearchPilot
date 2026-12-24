"""Snapshot unreviewed works and process one edition at a time in the AI worker."""

import requests
import re
import threading
from contextlib import contextmanager
from urllib.parse import quote

import db
import model_api as api
import analysis_engine as engine
import providers

# Preserve the version that supplied the evidence. Never assign a preprint
# abstract to a journal edition, or charge twice for one work.
PLAN = """
WITH ranked AS (
 SELECT w.id work_id, w.title, e.id edition_id, e.public_date,
        length(trim(d.abstract)) >= 100 ready,
        row_number() over(partition by w.id order by
            (length(trim(d.abstract))>=100) desc,
            (e.kind in ('journal','conference')) desc,e.public_date desc,e.id desc) as n
 FROM work w JOIN edition e ON w.id=e.work_id JOIN details d ON d.id=e.id
 WHERE w.merged_into is null and e.status='active'
 AND NOT EXISTS (
    SELECT 1 FROM edition other JOIN assessment a ON a.edition_id=other.id
    WHERE other.work_id=w.id and a.kind='review')
)
SELECT * FROM ranked WHERE n=1
ORDER BY ready DESC, (lower(title) like '%diffusion%' or title like '%扩散%') DESC,
         public_date DESC, work_id
"""
active = set()
guard = threading.Lock()


@contextmanager
def exclusive(work_id):
    with guard:
        if work_id in active:
            raise api.Deferred("这篇论文正在分析，请等待完成")
        active.add(work_id)
    try:
        yield
    finally:
        with guard:
            active.discard(work_id)


def snapshot(con, cfg):
    plan = db.rows(con, PLAN)
    info = dict(available=len(plan), ready=sum(r["ready"] for r in plan))
    run = con.execute("SELECT * FROM batch_run ORDER BY id DESC LIMIT 1").fetchone()
    if not run:
        return info
    tasks = db.rows(
        con,
        """SELECT t.id,t.work_id,t.edition_id,t.state,t.message,t.updated,w.title,e.edition_key,
        json_extract(a.data,'$.score') score,a.model
        FROM batch_task t JOIN work w ON t.work_id=w.id JOIN edition e ON t.edition_id=e.id
        LEFT JOIN assessment a ON a.id=t.report_id WHERE batch_id=? ORDER BY t.id""",
        run["id"],
    )
    counts = {
        k: 0 for k in ("queued", "working", "done", "failed", "missing", "skipped")
    }
    for t in tasks:
        counts[t["state"]] += 1
    waiting = (
        run["state"] == "running"
        and not counts["working"]
        and cfg["used"] >= cfg["daily"]
    )
    return dict(info, **dict(run), counts=counts, items=tasks, waiting=waiting)


def reviewed(con, wid):
    return con.execute(
        """select 1 from edition e join assessment a on e.id=a.edition_id
        where e.work_id=? and a.kind='review' limit 1""",
        (wid,),
    ).fetchone()


def finish_if_idle(con, rid):
    con.execute(
        """update batch_run set state='finished',finished=?,reason='' where id=?
      and not exists(select 1 from batch_task where batch_id=? and state in ('queued','working'))""",
        (db.now(), rid, rid),
    )


def control(action, run_id=None):
    with db.database() as con:
        con.execute("BEGIN IMMEDIATE")
        last = con.execute(
            "SELECT * FROM batch_run ORDER BY id DESC LIMIT 1"
        ).fetchone()
        if action == "start":
            if last and last["state"] != "finished":
                raise api.Problem("已有进行中的批次")
            plan = db.rows(con, PLAN)
            if not plan:
                raise api.Problem("没有尚未分析的有效论文")
            now = db.now()
            rid = con.execute(
                "insert into batch_run(state,created) values('running',?)", (now,)
            ).lastrowid
            con.executemany(
                """insert into batch_task(batch_id,work_id,edition_id,state,updated)
                values(?,?,?,'queued',?)""",
                [(rid, p["work_id"], p["edition_id"], now) for p in plan],
            )
            return rid
        if not last or last["id"] != run_id:
            raise api.Problem("批次已变更，请刷新")
        if action == "pause" and last["state"] == "running":
            con.execute(
                "update batch_run set state='paused',reason='手动暂停' where id=?",
                (run_id,),
            )
        elif action == "resume" and last["state"] == "paused":
            con.execute(
                "update batch_run set state='running',reason='',failures=0 where id=?",
                (run_id,),
            )
        elif action == "retry" and last["state"] == "finished":
            count = con.execute(
                """update batch_task set state='queued',message='',updated=?
                where batch_id=? and state in ('failed','missing')""",
                (db.now(), run_id),
            ).rowcount
            if not count:
                raise api.Problem("没有可重试项")
            con.execute(
                "update batch_run set state='running',finished=null,reason='',failures=0 where id=?",
                (run_id,),
            )
        else:
            raise api.Problem("批次状态已变化，请重新查看")
        return run_id


def recover(con):
    con.execute(
        "update batch_task set state='queued',message='',updated=? where state='working'",
        (db.now(),),
    )


def lookup(item):
    """Ask the two configured public registries only for a matching DOI."""
    key = item["edition_key"].lower()
    if not re.fullmatch(r"10\.\d{4,9}/\S+", key):
        return None
    part = quote(key, safe="/")
    for name, url in [
        ("OpenAlex", "https://api.openalex.org/works/https://doi.org/"),
        ("Crossref", "https://api.crossref.org/works/"),
    ]:
        try:
            raw = providers.request(url + part, {}).json()
            record = (
                providers.alex(raw)
                if name == "OpenAlex"
                else providers.cross(raw["message"])
            )
            if record["key"] == key and len(record["abstract"].strip()) >= 100:
                return name, record["abstract"]
        except (ValueError, KeyError, TypeError, requests.RequestException):
            continue
    return None


def allowed(con, t):
    return con.execute(
        """select 1 from batch_run r join batch_task t on r.id=t.batch_id
        where r.state='running' and t.state='working' and t.id=?""",
        (t["id"],),
    ).fetchone()


def resolve(con, t, state, reason="", obj=None):
    """Persist the report and its progress marker in the same SQLite transaction."""
    rid = t["batch_id"]
    report = None
    if obj:
        report = engine.save(con, t["edition_id"], obj)
    con.execute(
        "update batch_task set state=?,message=?,report_id=?,updated=? where id=?",
        (state, reason, report, db.now(), t["id"]),
    )
    if state == "failed":
        con.execute("update batch_run set failures=failures+1 where id=?", (rid,))
        fatal = reason.startswith(("HTTP 401", "HTTP 402", "HTTP 403", "HTTP 429"))
        con.execute(
            """update batch_run set state='paused',reason=? where state='running'
            and id=? and (failures>=3 or ?)""",
            ("已自动暂停，请检查接口及额度。" + reason, rid, fatal),
        )
    elif state == "done":
        con.execute("update batch_run set failures=0 where id=?", (rid,))
    if state != "queued":
        finish_if_idle(con, rid)


def obsolete(con, t):
    r = con.execute(
        "select work_id,status from edition where id=?", (t["edition_id"],)
    ).fetchone()
    return (
        not r
        or r["work_id"] != t["work_id"]
        or r["status"] != "active"
        or reviewed(con, t["work_id"])
    )


def process(t):
    with exclusive(t["work_id"]):
        with db.database() as con:
            if obsolete(con, t):
                resolve(con, t, "skipped", "已有报告或论文状态发生变化")
                return
            item = engine.paper(con, t["edition_id"])
        if len(item["abstract"].strip()) < 100:
            result = lookup(item)
            with db.database() as con:
                con.execute("BEGIN IMMEDIATE")
                if result:
                    name, text = result
                    con.execute(
                        """update details set abstract=?,provider=case when instr(provider,?)=0
                    then provider||' · '||? else provider end where id=? and length(trim(abstract))<100""",
                        (text, name, name, t["edition_id"]),
                    )
                item = engine.paper(con, t["edition_id"])
                if len(item["abstract"].strip()) < 100:
                    resolve(
                        con, t, "missing", "未找到足够的公开摘要，请补充 PDF 或稍后重试"
                    )
                    return
        with db.database() as con:
            if not allowed(con, t):
                raise api.Deferred("已暂停")
            cfg = api.settings(con)
            cfg["task_id"] = t["id"]
        obj = engine.analyze(item, cfg, "batch")
        with db.database() as con:
            con.execute("begin immediate")
            if obsolete(con, t):
                resolve(con, t, "skipped", "已有报告或论文状态发生变化")
            else:
                resolve(con, t, "done", obj=obj)


def step(changed):
    """Called by the single background consumer when no new papers need screening."""
    with db.database() as con:
        con.execute("BEGIN IMMEDIATE")
        cfg = api.public(con)
        if cfg["used"] >= cfg["daily"]:
            return False
        t = con.execute(
            """select t.* from batch_task t join batch_run r on r.id=t.batch_id
            where t.state='queued' and r.state='running' order by t.id limit 1"""
        ).fetchone()
        if not t:
            return False
        con.execute(
            "update batch_task set state='working',updated=? where id=?",
            (db.now(), t["id"]),
        )
    changed()
    try:
        process(t)
    except Exception as e:
        with db.database() as con:
            con.execute("begin immediate")
            if isinstance(e, api.Deferred):
                resolve(con, t, "queued")
            else:
                resolve(
                    con,
                    t,
                    "failed",
                    (
                        str(e)
                        if isinstance(e, api.Problem)
                        else "分析失败，请检查模型响应后重试"
                    ),
                )
    finally:
        changed()
    return True
