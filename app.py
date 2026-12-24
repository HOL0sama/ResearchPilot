import secrets
import sqlite3
import threading
import os
import re
import json
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import Response
from starlette.middleware.trustedhost import TrustedHostMiddleware
from db import *
from local import capture, scan, watch_sources, changes
import library as lib
import screening
import analysis_engine as engine
from model_api import Problem


@asynccontextmanager
async def lifespan(app):
    init()
    stop = threading.Event()
    if not os.getenv("RP_TEST"):
        threading.Thread(target=lib.scheduler, args=(stop,), daemon=True).start()
        threading.Thread(target=watch_sources, args=(stop,), daemon=True).start()
    if not os.getenv("RP_TEST") or os.getenv("RP_TEST_WORKER"):
        threading.Thread(target=screening.worker, args=(stop,), daemon=True).start()
    yield
    stop.set()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(
    TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"]
)


@app.middleware("http")
async def private(request: Request, call_next):
    if request.url.path.startswith("/api/") and (
        request.headers.get("x-pilot") != "1"
        or request.headers.get("origin", str(request.base_url).rstrip("/"))
        != str(request.base_url).rstrip("/")
    ):
        return Response(status_code=403)
    res = await call_next(request)
    res.headers.update(
        {
            "X-Frame-Options": "DENY",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
        }
    )
    return res


@app.get("/api/status")
def status():
    return dict(lib.status, changes=changes.copy(), aiRevision=screening.generation)


@app.get("/api/ai")
def ai_state():
    return screening.summary()


@app.get("/api/review/{eid}")
def reports(eid: int, pid: int = 0):
    return engine.history(eid, pid)


@app.post("/api/ai")
def analyze(b: dict):
    try:
        return screening.run(b)
    except Problem as e:
        raise HTTPException(400, str(e)) from None
    except Exception:
        raise HTTPException(400, "无法完成，请核对配置、文件格式和输入内容") from None


@app.get("/api/all")
def all_data():
    with database() as db:
        return dict(
            projects=rows(
                db, "select * from project where not archived order by id desc"
            ),
            archived=rows(db, "select id,name from project where archived"),
            feeds=rows(db, "select * from feed"),
            watch=rows(db, "select * from watch"),
            pref=dict(db.execute("select * from pref").fetchone()),
            sync=rows(db, "select * from sync order by key"),
            inbox=rows(
                db,
                "select * from event join inbox on event.id=inbox.event_id where visible_at not in ('pending','skipped') order by visible_at desc",
            ),
            pending=db.execute(
                "select count(*) from inbox where visible_at='pending'"
            ).fetchone()[0],
            papers=lib.getlibrary(db),
            home=str(HOME),
        )


def project_data(db, pid, q="", full=False):
    entries = rows(
        db,
        "select e.*,c.evidence_id from entry e left join citation c on e.id=c.entry_id where project_id=? order by e.id desc",
        pid,
    )
    snaps = rows(
        db,
        """select s.*, (select substr(excerpt,1,180) from evidence where snapshot_id=s.id order by id limit 1) preview
        from snapshot s where project_id=? order by id desc""",
        pid,
    )
    evidence = (
        rows(
            db,
            "select e.* from evidence e join snapshot s on s.id=e.snapshot_id where s.project_id=?",
            pid,
        )
        if full
        else []
    )
    if q:
        search = "search match ?" if len(q) >= 3 else "body like ?"
        pattern = '"' + q.replace('"', '""') + '"' if len(q) >= 3 else "%" + q + "%"
        evidence = rows(
            db,
            "select e.id,snapshot_id,anchor,substr(excerpt,max(1,instr(lower(excerpt),lower(?))-60),250) excerpt from search join evidence e on e.id=search.rowid join snapshot s on s.id=e.snapshot_id where project_id=? and "
            + search
            + " limit 80",
            q,
            pid,
            pattern,
        )
        ids = {e["snapshot_id"] for e in evidence}
        snaps = [
            s
            for s in snaps
            if s["id"] in ids
            or q.casefold() in (s["locator"] + s["revision"]).casefold()
        ]
        entries = [e for e in entries if q.casefold() in e["payload"].casefold()]
    return dict(
        sources=rows(db, "select * from source where project_id=?", pid),
        snapshots=snaps,
        entries=entries,
        relations=[
            dict(r, data=json.loads(r["data"]))
            for r in rows(
                db,
                """select a.id,a.edition_id,a.created,a.model,a.data,e.work_id,w.title from assessment a
          join edition e on a.edition_id=e.id join work w on w.id=e.work_id
          where a.project_id=? and a.kind='relation' order by a.id desc""",
                pid,
            )
        ],
        evidence=evidence,
        reading=rows(
            db,
            "select r.*,e.work_id,e.edition_key,w.title from reading r join edition e on r.edition_id=e.id join work w on w.id=e.work_id where project_id=? order by r.id desc",
            pid,
        ),
    )


@app.get("/api/project/{pid}")
def get_project(pid: int, q: str = "", export: str = ""):
    with database() as db:
        data = project_data(db, pid, q, bool(export))
        if not export:
            return data
        data["project"] = dict(
            db.execute("select * from project where id=?", (pid,)).fetchone()
        )
    raw = json.dumps(data, indent=2, ensure_ascii=False)
    if export == "md":
        raw = "# " + data["project"]["name"] + "\n\n" + data["project"]["goal"] + "\n\n"
        for e in data["entries"]:
            raw += f"## {e['kind']} · {e['state']} · v{e['revision']}\n\n{e['payload']}\n\n"
        for r in data["reading"]:
            raw += f"## {r['title']}\n\n{r['edition_key']} · {r['action']}\n\n{r['note']}\n\n"
        for r in data["relations"]:
            raw += f"## AI 关联分析 · {r['title']} · {r['model']}\n\n"
            for k in ["connection", "conflicts", "experiment"]:
                raw += r["data"][k] + "\n\n"
        for s in data["snapshots"]:
            raw += f"## {s['locator']} · {s['revision']}\n\n"
            for e in data["evidence"]:
                if e["snapshot_id"] == s["id"]:
                    raw += f"### {e['anchor']}\n\n{e['excerpt']}\n\n"
    return Response(raw, media_type="text/plain")


@app.get("/api/snapshot/{sid}")
def snapshot(sid: int):
    with database() as db:
        return rows(db, "select * from evidence where snapshot_id=? order by id", sid)


def run(op, b):
    pid = b.get("pid")
    if op == "scan":
        return scan(pid, b["path"], b["mode"], b.get("branch", ""), b.get("limit", 30))
    if op == "capture":
        return capture(pid, b["token"], b["selected"])
    if op == "sync":
        q = b.get("query", "").strip()
        if len(q) > 160:
            raise ValueError("检索词过长")
        if not lib.launch(True, q):
            raise ValueError("正在检索，请稍后重试")
        return True
    with database() as db:
        if op == "project":
            if not b["name"].strip():
                raise ValueError("请填写项目名称")
            if not pid:
                return db.execute(
                    "insert into project(name,goal) values(?,?)", (b["name"], b["goal"])
                ).lastrowid
            db.execute(
                "update project set name=?,goal=?,cloud_mode=? where id=?",
                (b["name"], b["goal"], b["cloud_mode"], pid),
            )
        elif op == "archive":
            db.execute(
                "update project set archived=? where id=?", (int(b["archived"]), pid)
            )
        elif op == "detach":
            db.execute("delete from source where project_id=? and id=?", (pid, b["id"]))
            changes.pop(str(b["id"]), None)
        elif op == "entry":
            if not b["payload"].strip():
                raise ValueError("请输入研究记录")
            row = db.execute(
                "select * from entry where id=? and project_id=?", (b.get("id"), pid)
            ).fetchone()
            key = row["identity_key"] if row else secrets.token_hex(12)
            n = row["revision"] + 1 if row else 1
            eid = db.execute(
                "insert into entry(project_id,kind,identity_key,revision,payload,state,created_at) values(?,?,?,?,?,?,?)",
                (
                    pid,
                    row["kind"] if row else b["kind"],
                    key,
                    n,
                    b["payload"],
                    b["state"],
                    now(),
                ),
            ).lastrowid
            if b.get("evidence_id"):
                db.execute(
                    "insert into citation values(?,?,'context')",
                    (eid, b["evidence_id"]),
                )
        elif op == "paper":
            if "fav" in b:
                db.execute(
                    "update personal set fav=? where work_id=?",
                    (int(b["fav"]), b["id"]),
                )
            if "state" in b:
                db.execute(
                    "update personal set state=? where work_id=?", (b["state"], b["id"])
                )
                if pid:
                    db.execute(
                        "insert into reading(project_id,edition_id,action,note,created_at) values(?,?,?,?,?)",
                        (pid, b["edition"], b["state"], b.get("note", ""), now()),
                    )
                if b["state"] != "未读":
                    db.execute(
                        "update inbox set visible_at='skipped' where visible_at='pending' and event_id in (select id from event where work_id=?)",
                        (b["id"],),
                    )
        elif op == "merge":
            lib.merge(db, b["keep"], b["id"])
        elif op == "distinct":
            db.execute(
                "update edition set status='active' where work_id=? and status='review'",
                (b["id"],),
            )
        elif op == "inbox":
            db.execute(
                'update inbox set read_at=? where event_id=coalesce(?,event_id) and visible_at not in ("pending","skipped")',
                (now(), b.get("id")),
            )
        elif op == "digest":
            lib.digest(db, True)
        elif op == "watch":
            if b.get("id"):
                db.execute("delete from watch where id=?", (b["id"],))
            elif b["term"].strip():
                db.execute(
                    "insert into watch(kind,term) values(?,?)",
                    (b["kind"], b["term"].strip()),
                )
            db.execute("update sync set next_at=''")
        elif op == "feed":
            if b.get("id"):
                db.execute("update feed set enabled=1-enabled where id=?", (b["id"],))
            elif b["name"].strip() and b["query"].strip():
                db.execute(
                    "insert into feed(name,query) values(?,?)",
                    (b["name"].strip(), b["query"].strip()),
                )
        elif op == "pref":
            values = [
                int(b[k]) for k in ("period", "priority", "weekday", "hour", "size")
            ]
            if not all(
                l <= v <= u
                for v, (l, u) in zip(
                    values, [(1, 168), (1, 168), (0, 6), (0, 23), (1, 50)]
                )
            ):
                raise ValueError("检查频率、数量或时间范围")
            db.execute(
                "update pref set period=?,priority=?,weekday=?,hour=?,size=?", values
            )
            db.execute("update sync set next_at=''")
        else:
            raise ValueError("未知操作")
    return True


@app.post("/api/{op}")
def action(op: str, b: dict):
    try:
        return run(op, b)
    except sqlite3.IntegrityError as e:
        raise HTTPException(409, "记录重复或关联无效，请刷新后检查。") from e
    except Exception as e:
        raise HTTPException(400, str(e)[:300]) from e
