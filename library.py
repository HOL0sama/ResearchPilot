from db import *
from providers import norm, reasons, match, fetch, doi
import threading
import time
import re
import hashlib
import screening
import analysis_engine as analysis
from difflib import SequenceMatcher

PROVIDERS = ("Crossref", "OpenAlex", "arXiv")
FORMAL = ("journal", "conference")
status = {"running": False, "current": "", "errors": [], "last": "", "result": []}
lock = threading.Lock()


def store(db, item, provider, feeds, watches, notify=False):
    """Create one event per work. Merge metadata only on strong identity."""
    if not item["title"] or not item["key"]:
        return
    ids = set(item["ids"] + [item["key"]])
    matches = {
        r[0]
        for key in ids
        for r in db.execute(
            "select work_id from work_identifier where external_id=?", (key,)
        )
    }
    key = item["key"]
    current = db.execute("select * from edition where edition_key=?", (key,)).fetchone()
    if current:
        matches.add(current["work_id"])
    title = norm(item["title"])
    author = norm(next(iter(item["authors"]), ""))
    similar = False
    if not matches and author:
        for row in db.execute(
            "select w.id,w.title,d.authors,e.kind from work w join edition e on e.work_id=w.id join details d on d.id=e.id where w.merged_into is null"
        ):
            if norm(next(iter(json.loads(row["authors"])), "")) != author:
                continue
            previous = norm(row["title"])
            equivalent = previous == title or (
                min(len(previous), len(title)) > 42
                and (previous.endswith(title) or title.endswith(previous))
                and len(item["authors"]) > 1
                and json.loads(row["authors"])[:2] == item["authors"][:2]
            )
            if equivalent and (row["kind"] not in FORMAL or item["kind"] not in FORMAL):
                matches.add(row["id"])
            elif SequenceMatcher(None, previous, title).ratio() > 0.9:
                similar = True
    if len(matches) > 1:
        # The linked DOI may have arrived after the two versions were ingested.
        chosen = min(matches)
        for other in matches - {chosen}:
            merge(db, chosen, other)
    new = not matches
    wid = (
        db.execute("insert into work(title) values(?)", (item["title"],)).lastrowid
        if new
        else min(matches)
    )
    formal = db.execute(
        "select 1 from edition where work_id=? and kind in ('journal','conference')",
        (wid,),
    ).fetchone()
    if item["kind"] in FORMAL:
        db.execute("update work set title=? where id=?", (item["title"], wid))
    for identifier in ids:
        db.execute(
            "insert or ignore into work_identifier values('external',?,?)",
            (identifier, wid),
        )
    if not current:
        eid = db.execute(
            "insert into edition(work_id,kind,edition_key,public_date,venue,url,status) values(?,?,?,?,?,?,?)",
            (
                wid,
                item["kind"],
                key,
                item["date"],
                item["venue"],
                item["url"],
                "review" if new and similar else "active",
            ),
        ).lastrowid
    else:
        eid = current["id"]
        if (
            current["kind"] not in FORMAL
            and item["kind"] in FORMAL
            or provider == "Crossref"
            and item["kind"] != "unknown"
        ):
            db.execute(
                "update edition set kind=?,venue=?,public_date=?,url=? where id=?",
                (item["kind"], item["venue"], item["date"], item["url"], eid),
            )
    db.execute(
        """insert into details values(?,?,?,?,?,?) on conflict(id) do update set
    abstract=case when length(excluded.abstract)>length(abstract) then excluded.abstract else abstract end,
    authors=case when authors='[]' then excluded.authors else authors end,
    pdf=case when pdf='' then excluded.pdf else pdf end,
    provider=case when instr(provider,excluded.provider)=0 then provider||' · '||excluded.provider else provider end""",
        (
            eid,
            dump(item["authors"]),
            item["abstract"],
            provider,
            dump(item["ids"]),
            item["pdf"],
        ),
    )
    payload = dump(item)
    sig = hashlib.sha256(payload.encode()).hexdigest()
    db.execute(
        "insert or ignore into observation(provider,provider_key,observed_at,digest,raw_ref) values(?,?,?,?,?)",
        (provider, key, now(), sig, payload),
    )
    db.execute(
        "insert or ignore into observation_match select id,?,'metadata' from observation where provider=? and provider_key=? and digest=?",
        (eid, provider, key, sig),
    )
    db.executemany(
        "insert or ignore into tags values(?,?)", [(wid, f["id"]) for f in feeds]
    )
    db.execute(
        "insert or ignore into personal(work_id,state) values(?,?)", (wid, "未读")
    )
    hits = reasons(item, watches)
    if (
        not notify
        or similar
        or db.execute(
            "select 1 from edition where work_id=? and status='review'", (wid,)
        ).fetchone()
    ):
        return wid
    event = db.execute(
        "select * from event where work_id=? and kind='new'", (wid,)
    ).fetchone()
    if formal or current or not new:
        if not formal and item["kind"] in FORMAL:
            pending = (
                db.execute(
                    "select * from inbox where event_id=? and visible_at='pending'",
                    (event["id"],),
                ).fetchone()
                if event
                else None
            )
            if pending:
                db.execute(
                    "update event set edition_id=? where id=?", (eid, event["id"])
                )
            else:
                create_event(db, wid, eid, "published", ["正式发表"] + hits, True)
        if event and hits:
            db.execute(
                "update inbox set route='priority', visible_at=? where event_id=? and visible_at='pending'",
                (now(), event["id"]),
            )
            db.execute(
                "update event set reasons=? where id=?",
                (dump(sorted(set(json.loads(event["reasons"]) + hits))), event["id"]),
            )
        return wid
    create_event(db, wid, eid, "new", hits or [f["name"] for f in feeds], bool(hits))
    return wid


def create_event(db, wid, eid, kind, why, priority):
    cur = db.execute(
        "insert or ignore into event(work_id,edition_id,kind,change_key,reasons,created_at) values(?,?,?,?,?,?)",
        (wid, eid, kind, "first", dump(why), now()),
    )
    if cur.rowcount:
        db.execute(
            "insert into inbox(event_id,route,visible_at) values(?,?,?)",
            (
                cur.lastrowid,
                "priority" if priority else "digest",
                now() if priority else "pending",
            ),
        )


def merge(db, keep, other):
    if keep == other:
        return
    if (
        db.execute(
            "select count(*) from work where id in (?,?) and merged_into is null",
            (keep, other),
        ).fetchone()[0]
        != 2
    ):
        raise ValueError("合并目标无效")
    db.execute("PRAGMA defer_foreign_keys=ON")
    db.execute(
        'update edition set work_id=?,status=case when status="review" then "active" else status end where work_id=?',
        (keep, other),
    )
    db.execute("update work_identifier set work_id=? where work_id=?", (keep, other))
    db.execute(
        "insert or ignore into tags select ?,feed_id from tags where work_id=?",
        (keep, other),
    )
    db.execute("delete from tags where work_id=?", (other,))
    for e in rows(db, "select * from event where work_id=?", other):
        duplicate = db.execute(
            "select id from event where work_id=? and kind=?", (keep, e["kind"])
        ).fetchone()
        if duplicate:
            db.execute("delete from inbox where event_id=?", (e["id"],))
            db.execute("delete from event where id=?", (e["id"],))
        else:
            db.execute("update event set work_id=? where id=?", (keep, e["id"]))
    db.execute(
        "update personal set fav=max(fav,(select fav from personal where work_id=?)),state=case when state='未读' then (select state from personal where work_id=?) else state end where work_id=?",
        (other, other, keep),
    )
    db.execute("update work set merged_into=? where id=?", (keep, other))


def digest(db, force=False):
    cfg = db.execute("select * from pref").fetchone()
    t = dt.datetime.now()
    last = t.replace(
        hour=cfg["hour"], minute=0, second=0, microsecond=0
    ) - dt.timedelta(days=(t.weekday() - cfg["weekday"]) % 7)
    if last > t:
        last -= dt.timedelta(days=7)
    batch = str(last)
    if (
        not force
        and db.execute("select 1 from inbox where batch_key=?", (batch,)).fetchone()
    ):
        return
    items = rows(
        db,
        """select i.event_id,e.id as edition_id from inbox i join event v on i.event_id=v.id join edition e on e.id=v.edition_id
        join personal p on p.work_id=v.work_id join work w on w.id=v.work_id where i.visible_at='pending' and v.created_at<=?
        and p.state='未读' order by (lower(w.title) like '%diffusion%') desc,e.public_date desc""",
        now() if force else last.isoformat(),
    )
    if items:
        ratings = analysis.overview(db)
        items.sort(
            key=lambda r: ratings.get(r["edition_id"], {}).get("score", -1),
            reverse=True,
        )
    db.executemany(
        "update inbox set visible_at=?,batch_key=? where event_id=?",
        [(now(), batch, i["event_id"]) for i in items[: cfg["size"]]],
    )
    db.executemany(
        "update inbox set visible_at='skipped' where event_id=?",
        [(i["event_id"],) for i in items[cfg["size"] :]],
    )


def getlibrary(db):
    reviews = analysis.overview(db)
    items = {
        r["id"]: dict(r, versions=[], tags=[])
        for r in rows(
            db,
            "select w.id,w.title,p.fav,p.state from work w join personal p on p.work_id=w.id where merged_into is null",
        )
    }
    for e in rows(
        db,
        """select e.*,d.authors,d.abstract,d.provider,d.pdf from edition e join details d on d.id=e.id order by
        case when kind in ('journal','conference') then 1 else 0 end desc, public_date desc, e.id desc""",
    ):
        e["authors"] = json.loads(e["authors"])
        e["ai"] = reviews.get(e["id"])
        items[e["work_id"]]["versions"].append(e)
    for r in rows(db, "select * from tags"):
        if r["work_id"] in items:
            items[r["work_id"]]["tags"].append(r["feed_id"])
    return sorted(
        items.values(), key=lambda i: i["versions"][0]["public_date"], reverse=True
    )


def run_source(provider, feeds, watch, cfg, force, query):
    today = dt.date.today()
    found = set()
    for f in feeds:
        q = query or f["query"]
        if (
            doi(q).startswith("10.")
            and provider != "Crossref"
            or q.lower().startswith("arxiv:")
            and provider != "arXiv"
        ):
            continue
        key = provider + " · " + f["name"]
        with database() as db:
            state = db.execute("select * from sync where key=?", (key,)).fetchone()
            cp = db.execute(
                "select completed_until from checkpoint where source=? and query_fingerprint=?",
                (provider, q),
            ).fetchone()
        if not force and state and state["next_at"] > now():
            continue
        status["current"] = key
        baseline = not cp or bool(query)
        start = (
            str(today - dt.timedelta(days=730))
            if baseline
            else str(dt.date.fromisoformat(cp[0]) - dt.timedelta(days=3))
        )
        stop = str(today)
        cursor = ""
        if not query and state and state["cursor"]:
            start, stop, cursor = state["start"], state["stop"], state["cursor"]
        count = 0
        error = ""
        try:
            for page in range(4):
                data, nxt = fetch(provider, q, start, stop, cursor, baseline)
                with database() as db:
                    db.execute("BEGIN IMMEDIATE")
                    for item in data:
                        if not query and not match(item, f):
                            continue
                        if query and not (
                            doi(q).startswith("10.")
                            or q.lower().startswith("arxiv:")
                            or match(item, {"id": 100, "query": q})
                        ):
                            continue
                        pool = rows(db, "select * from feed") if query else feeds
                        tags = [t for t in pool if t["id"] and match(item, t)]
                        fresh = item["date"] >= str(today - dt.timedelta(days=7))
                        recent = item["date"] >= str(
                            dt.date.fromisoformat(start) - dt.timedelta(days=14)
                        )
                        wid = screening.stage(
                            db,
                            item,
                            provider,
                            tags,
                            not query and (fresh or not baseline and recent),
                            query,
                        )
                        if wid:
                            found.add(wid)
                        count += 1
                # Crossref query.title is a ranked OR search. Limit irrelevant tails.
                if (
                    baseline
                    or not nxt
                    or (
                        provider == "Crossref"
                        and data
                        and not any(match(x, f) for x in data)
                    )
                ):
                    cursor = ""
                    break
                cursor = nxt
                time.sleep(1)
        except Exception as e:
            error = str(e)[:170]
            status["errors"].append(key + " · " + error)
            if "HTTP 400" in error:
                cursor = ""
        if not query:
            delay = (
                dt.timedelta(minutes=30)
                if error
                else (
                    dt.timedelta(minutes=5)
                    if cursor
                    else dt.timedelta(hours=cfg["priority"] if watch else cfg["period"])
                )
            )
            with database() as db:
                db.execute(
                    "insert or replace into sync values(?,?,?,?,?,?,?,?)",
                    (
                        key,
                        now(),
                        error,
                        count,
                        (dt.datetime.now() + delay).isoformat(),
                        start,
                        stop,
                        cursor,
                    ),
                )
                if not error and not cursor:
                    db.execute(
                        "insert or replace into checkpoint values(?,?,?)",
                        (provider, q, stop),
                    )
        if provider == "Crossref":
            time.sleep(0.7)
    return found


def run(force=False, query=""):
    from concurrent.futures import ThreadPoolExecutor

    try:
        with database() as db:
            feeds = rows(db, "select * from feed where enabled=1")
            watch = rows(db, "select * from watch")
            cfg = db.execute("select * from pref").fetchone()
        if query:
            feeds = [dict(id=0, name="手动检索", query=query)]
        found = set()
        with ThreadPoolExecutor(max_workers=3) as pool:
            tasks = [
                pool.submit(run_source, p, feeds, watch, cfg, force, query)
                for p in PROVIDERS
            ]
            for task in tasks:
                found.update(task.result())
        with database() as db:
            digest(db)
        # A model can finish while the other providers are still fetching.
        status.update(result=sorted(found.union(status["result"])), last=now())
    except Exception as e:
        status["errors"].append(str(e)[:200])
    finally:
        status.update(running=False, current="")
        lock.release()


def launch(force=False, query=""):
    if not lock.acquire(False):
        return False
    status.update(running=True, current="准备检索", errors=[], result=[], query=query)
    threading.Thread(target=run, args=(force, query), daemon=True).start()
    return True


def scheduler(stop):
    while not stop.is_set():
        with database() as db:
            digest(db)
            if db.total_changes:
                status["last"] = now()
            due = any(
                not db.execute(
                    "select 1 from sync where key=? and next_at>?",
                    (p + " · " + r["name"], now()),
                ).fetchone()
                for r in rows(db, "select * from feed where enabled=1")
                for p in PROVIDERS
            )
        if due:
            launch()
        stop.wait(60)
