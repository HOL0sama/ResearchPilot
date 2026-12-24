import json
import os
import sqlite3
import datetime as dt
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HOME = Path(
    os.environ.get(
        "RESEARCHPILOT_HOME",
        Path(os.environ.get("LOCALAPPDATA", Path.home())) / "ResearchPilot",
    )
)
DB = HOME / "research.sqlite3"


def now():
    return dt.datetime.now().isoformat(timespec="seconds")


def dump(x):
    return json.dumps(x, ensure_ascii=False)


@contextmanager
def database():
    db = sqlite3.connect(DB, timeout=20)
    db.row_factory = sqlite3.Row
    db.execute("pragma foreign_keys=on")
    try:
        with db:
            yield db
    finally:
        db.close()


def rows(db, query, *args):
    return [dict(r) for r in db.execute(query, args)]


def init():
    HOME.mkdir(parents=True, exist_ok=True)
    with database() as db:
        db.execute("pragma journal_mode=wal")
        if not db.execute("pragma user_version").fetchone()[0]:
            db.executescript(
                "BEGIN;\n"
                + (ROOT / "schema.sql").read_text("utf8")
                + """
            ALTER TABLE project ADD COLUMN goal TEXT DEFAULT '';
            CREATE TABLE source(id INTEGER PRIMARY KEY,project_id INTEGER REFERENCES project(id), path TEXT, mode TEXT, branch TEXT, updated TEXT, UNIQUE(project_id,path,branch));
            CREATE VIRTUAL TABLE search USING fts5(body,tokenize='trigram');
            CREATE TABLE feed(id INTEGER PRIMARY KEY,name TEXT UNIQUE, query TEXT, enabled INTEGER DEFAULT 1);
            CREATE TABLE watch(id INTEGER PRIMARY KEY,kind TEXT,term TEXT, UNIQUE(kind,term));
            CREATE TABLE details(id INTEGER PRIMARY KEY REFERENCES edition(id), authors TEXT, abstract TEXT, provider TEXT, ids TEXT, pdf TEXT);
            CREATE TABLE tags(work_id INTEGER REFERENCES work(id), feed_id INTEGER REFERENCES feed(id), PRIMARY KEY(work_id,feed_id));
            CREATE TABLE personal(work_id INTEGER PRIMARY KEY REFERENCES work(id), state TEXT, fav INTEGER DEFAULT 0);
            CREATE TABLE sync(key TEXT PRIMARY KEY, checked TEXT, error TEXT, total INTEGER, next_at TEXT, start TEXT, stop TEXT, cursor TEXT);
            CREATE TABLE pref(id INTEGER PRIMARY KEY,period INTEGER,priority INTEGER, weekday INTEGER,hour INTEGER, size INTEGER);
            INSERT INTO pref VALUES(1,12,2,0,9,5);
            INSERT INTO feed(name,query) VALUES ('地震数据超分辨率','seismic super resolution'),('地震信号拓频','seismic bandwidth extension'),('地震数据去噪','seismic denoising');
            PRAGMA user_version=1;
            COMMIT;"""
            )
        if db.execute("pragma user_version").fetchone()[0] < 2:
            db.executescript(
                """BEGIN;
            ALTER TABLE project ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE source ADD COLUMN depth INTEGER NOT NULL DEFAULT 30;
            PRAGMA user_version=2;
            COMMIT;"""
            )
        if db.execute("pragma user_version").fetchone()[0] < 3:
            db.executescript(
                """BEGIN;
            CREATE TABLE ai_settings(
              id INTEGER PRIMARY KEY CHECK(id=1),endpoint TEXT,model TEXT,
              auth TEXT,protected TEXT,enabled INTEGER,daily INTEGER,threshold INTEGER,revision INTEGER);
            INSERT INTO ai_settings VALUES(1,'https://opencode.ai/zen/go/v1/chat/completions',
              'deepseek-v4.1-flash','go','',1,12,80,1);
            CREATE TABLE candidate(
              key TEXT PRIMARY KEY, title TEXT NOT NULL, records TEXT NOT NULL,
              state TEXT NOT NULL, error TEXT NOT NULL, created TEXT, query TEXT);
            CREATE TABLE assessment(
              id INTEGER PRIMARY KEY,edition_id INTEGER NOT NULL REFERENCES edition(id),
              project_id INTEGER REFERENCES project(id),kind TEXT NOT NULL,level TEXT NOT NULL,
              model TEXT,endpoint TEXT,created TEXT,signature TEXT UNIQUE,
              data TEXT NOT NULL,usage TEXT,context_ref TEXT,source_hash TEXT);
            CREATE INDEX analysis_lookup ON assessment(edition_id,project_id,id);
            CREATE TABLE ai_usage(id INTEGER PRIMARY KEY,created TEXT, purpose TEXT, model TEXT, status TEXT, tokens INTEGER);
            PRAGMA user_version=3;
            COMMIT;"""
            )
        if db.execute("pragma user_version").fetchone()[0] < 4:
            db.executescript(
                """BEGIN;
            CREATE TABLE batch_run(
              id INTEGER PRIMARY KEY, state TEXT NOT NULL CHECK(state IN ('running','paused','finished')),
              created TEXT NOT NULL, finished TEXT, reason TEXT NOT NULL DEFAULT '',
              failures INTEGER NOT NULL DEFAULT 0);
            CREATE UNIQUE INDEX one_live_batch ON batch_run((1)) WHERE state!='finished';
            CREATE TABLE batch_task(
              id INTEGER PRIMARY KEY, batch_id INTEGER NOT NULL REFERENCES batch_run(id),
              work_id INTEGER NOT NULL REFERENCES work(id), edition_id INTEGER NOT NULL REFERENCES edition(id),
              state TEXT NOT NULL CHECK(state IN ('queued','working','done','failed','missing','skipped')),
              message TEXT NOT NULL DEFAULT '', report_id INTEGER REFERENCES assessment(id),
              updated TEXT NOT NULL, UNIQUE(batch_id,work_id));
            CREATE INDEX batch_next ON batch_task(batch_id,state,id);
            PRAGMA user_version=4;
            COMMIT;"""
            )
