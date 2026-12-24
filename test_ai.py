import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
import json
import db
import screening
import model_api as api
import analysis_engine as engine
import library

quote = "Compared with the baseline the test SNR improved by 2.7 dB."
item = dict(
    key="arxiv:1234.56789v1",
    ids=["arxiv:1234.56789"],
    title="Seismic diffusion study",
    kind="preprint",
    date="2025-05-01",
    venue="arXiv",
    authors=["Test Author"],
    url="https://example.org/",
    extra=[],
    pdf="",
    abstract="The method adds an observation constraint to the diffusion model. "
    + quote,
)
result = dict(
    summary="使用频带约束的对照研究",
    method="条件生成",
    innovation="增加测量约束",
    limitations="仅限合成数据",
    improvements="跨工区验证",
    rationale="有消融与对照",
    scores=dict(novelty=9, rigor=8, usefulness=8, reproduction=8),
    evidence=[dict(source="A", quote="The method adds an observation constraint")],
    experiments=[dict(source="A", finding="提高 2.7 dB", quote=quote)],
)


class AI(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(setattr, db, "DB", db.DB)
        db.DB = Path(temp.name) / "t.sqlite"
        db.init()
        with db.database() as con:
            self.cfg = api.settings(con)
            con.execute(
                "insert into project(id,name,goal) values(1,'A','my goal'),(2,'B','unrelated')"
            )

    def stage(self, data=item, provider="arXiv"):
        with db.database() as con:
            screening.stage(con, data, provider, [dict(id=1)], True)

    def test_queue(self):
        self.stage()
        self.stage(provider="OpenAlex")
        self.assertEqual(len(screening.summary()["queue"]), 1)
        with patch.object(api, "call", side_effect=api.Problem("timeout")):
            with self.assertRaises(api.Problem):
                screening.process(item["key"])
        with db.database() as con:
            self.assertEqual(library.getlibrary(con), [])
            self.assertEqual(con.execute("select count(*) from inbox").fetchone()[0], 0)
        with patch.object(api, "call", return_value=(result, {})) as request:
            self.assertIsNone(screening.process(item["key"]))
            self.assertEqual(request.call_count, 0)
            screening.run({"op": "retry"})
            screening.process(item["key"])
            self.stage()
            self.assertEqual(request.call_count, 1)
        with db.database() as con:
            data = library.getlibrary(con)
            self.assertEqual(len(data), 1)
            self.assertEqual(data[0]["versions"][0]["ai"]["quality"], "高质量候选")
            self.assertEqual(con.execute("select count(*) from inbox").fetchone()[0], 1)
            self.assertFalse(con.execute("pragma foreign_key_check").fetchall())
        self.assertEqual(len(screening.summary()["queue"]), 0)

    def test_citations(self):
        source = {"A": item["abstract"]}
        a = engine.validate(result, source)
        a["prior"] = [{"id": "test"}]
        self.assertEqual(engine.quality(a, "PDF 文本", 80), "高质量")
        self.assertEqual(engine.quality(a, "PDF 文本", 90), "")
        bad = {
            **result,
            "experiments": [dict(source="A", quote=quote, finding="提升 9 dB")],
        }
        self.assertFalse(engine.validate(bad, source)["experiments"])
        with self.assertRaises(api.Problem):
            engine.validate({**bad, "evidence": []}, source)
        p = engine.result_passages(source)
        self.assertTrue(
            engine.validate(
                {**bad, "experiments": [dict(passage="T1", finding="提升 2.7 dB")]},
                source,
                p,
            )["experiments"]
        )

    def test_missing(self):
        self.stage(dict(item, abstract=""))
        self.assertEqual(screening.summary()["queue"][0]["state"], "missing")
        self.stage()
        self.assertEqual(screening.summary()["queue"][0]["state"], "queued")

    def test_project(self):
        self.stage()
        with patch.object(api, "call", return_value=(result, {})):
            screening.process(item["key"])
        b = dict(mode="link", pid=1, eid=1, revision=1, review=1)
        with self.assertRaises(api.Problem):
            engine.preview(b)
        with db.database() as con:
            con.execute("update project set cloud_mode='review'")
        options = engine.preview(b)["options"]
        self.assertEqual(len(options), 1)
        with patch.object(
            api,
            "call",
            return_value=(
                dict(
                    connection="match", conflicts="none", experiment="test", refs=["G"]
                ),
                {},
            ),
        ) as req:
            with self.assertRaises(api.Problem):
                engine.manual(dict(b, selected=[dict(options[0], text="unrelated")]))
            self.assertFalse(req.called)
            engine.manual(dict(b, selected=options))
            self.assertNotIn("unrelated", req.call_args.args[2])
            engine.manual(dict(b, selected=options))
            self.assertEqual(req.call_count, 1)
        self.assertEqual(len(engine.history(1, 2)), 1)
        self.assertEqual(len(engine.history(1, 1)), 2)
        with db.database() as con:
            con.execute("update project set cloud_mode='local'")
        with self.assertRaises(api.Problem):
            engine.manual(dict(b, selected=options))

    def test_credentials(self):
        with self.assertRaises(api.Problem):
            api.configure(dict(self.cfg, endpoint="https://example.org/v1"))
        with self.assertRaises(api.Problem):
            api.address("http://example.org/v1")
        custom = dict(
            self.cfg,
            auth="custom",
            endpoint="https://example.org/v1",
            key="exampleSecret",
        )
        self.assertTrue(api.configure(custom)["stored"])
        self.assertNotIn("exampleSecret", json.dumps(screening.summary()))
        with db.database() as con:
            self.assertNotIn("exampleSecret", str(api.settings(con)))
            self.assertEqual(api.key(api.settings(con)), "exampleSecret")
        with self.assertRaises(api.Problem):
            api.configure(dict(custom, key="", endpoint="https://example.net/v1"))

    def test_limits(self):
        cfg = api.configure(
            dict(self.cfg, auth="none", endpoint="http://127.0.0.1:19999/v1", daily=1)
        )
        with patch("requests.post", side_effect=api.requests.ConnectionError) as model:
            for _ in range(2):
                with self.assertRaises(api.Problem):
                    api.call(cfg, "system", "source", "auto", "key")
            self.assertEqual(model.call_count, 1)
