import os
import tempfile
import subprocess
import unittest
from pathlib import Path
import json
from unittest.mock import patch

import pymupdf
from fastapi.testclient import TestClient
import db, app, library, providers


class Pilot(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        old = db.DB
        db.DB = self.root / "test.sqlite"
        self.addCleanup(setattr, db, "DB", old)
        self.addCleanup(self.folder.cleanup)
        with patch.dict(os.environ, RP_TEST="1"):
            self.client = TestClient(app.app, headers={"X-Pilot": "1"}).__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.pid = self.send("project", name="Project", goal="BWE")

    def send(self, op, **body):
        r = self.client.post(
            "/api/" + op, json={"pid": getattr(self, "pid", 0), **body}
        )
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def get(self, path):
        r = self.client.get("/api/" + path)
        self.assertEqual(r.status_code, 200, r.text[:300])
        return r.json()

    def test_git(self):
        repo = self.root / "测试 repo"
        repo.mkdir()

        def g(*args):
            return subprocess.check_output(
                ["git", "-C", str(repo), *args],
                env={k: v for k, v in os.environ.items() if not k.startswith("GIT_")},
            )

        g("init", "-q")
        g("config", "user.email", "test@example.org")
        g("config", "user.name", "test")
        code = repo / "net.py"
        code.write_text("loss=1\n")
        (repo / "记录.md").write_text("paper memo", encoding="utf8")
        g("add", ".")
        g("commit", "-qm", "init")
        code.write_text("loss=2\n")
        g("add", "net.py")
        code.write_text("loss=3\n")
        (repo / "new.yaml").write_text("epochs: 4")
        (repo / ".env").write_text("nope")
        before = g("status", "--porcelain")

        def scan():
            return self.send("scan", path=str(repo), mode="git")

        data = scan()
        kinds = {i["kind"] for i in data["items"]}
        self.assertEqual(kinds, {"提交", "工作树", "暂存区", "新文件", "仓库文档"})
        self.assertIn("loss=1", data["items"][0]["preview"])
        self.assertNotIn("nope", str(data))
        self.assertEqual(
            self.send(
                "capture",
                token=data["token"],
                selected=[
                    i
                    for i, v in enumerate(data["items"])
                    if v["checked"] or v["kind"] == "工作树"
                ],
            ),
            3,
        )
        self.assertEqual({i["kind"] for i in scan()["items"]}, {"暂存区", "新文件"})
        self.assertEqual(before, g("status", "--porcelain"))

    def test_records(self):
        f = self.root / "实验.md"
        f.write_text("带外误差下降", encoding="utf8")
        with pymupdf.open() as doc:
            doc.new_page().insert_text((30, 40), "broadband seismic")
            doc.save(self.root / "test.pdf")

        def scan():
            return self.send("scan", path=str(self.root), mode="docs")

        data = scan()
        self.assertEqual(self.send("capture", token=data["token"], selected=[0, 1]), 2)
        self.assertEqual(len(scan()["items"]), 0)
        self.assertEqual(len(self.get("project/1?q=broadband")["snapshots"]), 1)
        e = self.get("project/1?q=带外误差")["evidence"][0]
        self.send(
            "entry", payload="obs", kind="experiment", state="草稿", evidence_id=e["id"]
        )
        self.send("entry", id=1, payload="changed", state="已确认", evidence_id=e["id"])
        self.assertEqual(len(self.get("project/1")["entries"]), 2)
        f.write_text("revision")
        self.assertEqual(len(scan()["items"]), 1)
        self.assertEqual(self.get("project/1?export=json")["entries"][0]["revision"], 2)
        self.assertEqual(
            self.client.get(
                "/api/all", headers={"Origin": "https://example.org"}
            ).status_code,
            403,
        )

    def test_papers(self):
        def paper(k, kind="preprint", ids=None):
            return dict(
                key=k,
                title="Seismic denoising with diffusion",
                authors=["A Lee"],
                date="2026-11-01",
                venue="X",
                url="https://example.org/",
                pdf="",
                abstract="",
                kind=kind,
                ids=ids or [k],
                extra=[],
            )

        feeds = [dict(id=3, name="去噪")]
        with db.database() as con:
            for _ in range(2):
                library.store(
                    con,
                    paper("arxiv:v1"),
                    "arXiv",
                    feeds,
                    [dict(term="A Lee", kind="author")],
                    True,
                )
            for _ in range(2):
                library.store(
                    con,
                    paper("doi", "journal", ["arxiv:v1"]),
                    "Crossref",
                    feeds,
                    [],
                    True,
                )
        data = self.get("all")
        self.assertEqual(len(data["papers"]), 1)
        self.assertEqual(len(data["papers"][0]["versions"]), 2)
        self.assertEqual(len(data["inbox"]), 2)
        self.send("paper", id=1, edition=1, note="note", state="已读")
        self.assertEqual(self.get("project/1")["reading"][0]["edition_key"], "arxiv:v1")
        self.send("inbox")
        with db.database() as con:
            k = library.store(
                con,
                {**paper("other", "journal"), "title": "Another seismic paper"},
                "Crossref",
                feeds,
                [],
                True,
            )
        self.send("digest")
        self.assertEqual(len(self.get("all")["inbox"]), 3)
        self.send("merge", keep=1, id=k)
        self.assertEqual(len(self.get("all")["papers"]), 1)

    def test_catchup(self):
        feeds = [dict(id=3, name="noise", query="seismic noise")]
        cfg = dict(period=12, priority=2)
        with db.database() as con:
            con.execute(
                "insert into checkpoint values ('Crossref','seismic noise','2026-01-01')"
            )
        with patch.object(
            library, "fetch", side_effect=[([], "page2"), ValueError("timeout")]
        ) as fetch:
            library.run_source("Crossref", feeds, [], cfg, True, "")
            self.assertEqual(fetch.call_args.args[2], "2025-12-29")
        with db.database() as con:
            self.assertEqual(
                con.execute("select completed_until from checkpoint").fetchone()[0],
                "2026-01-01",
            )
        with patch.object(library, "fetch", return_value=([], "")) as fetch:
            library.run_source("Crossref", feeds, [], cfg, True, "")
            self.assertEqual(fetch.call_args.args[4], "page2")


if __name__ == "__main__":
    unittest.main()
