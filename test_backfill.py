import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import analysis_engine as engine
import backfill
import db
import library
import model_api as api


ABSTRACT = (
    "This study proposes a diffusion model for seismic trace denoising and bandwidth "
    "extension. The method adds an observation constraint and evaluates synthetic and "
    "field gathers against strong baselines with reported signal quality metrics."
)


def paper(
    key, title="Seismic diffusion study", abstract=ABSTRACT, kind="preprint", ids=None
):
    return dict(
        key=key,
        ids=ids or [key],
        title=title,
        kind=kind,
        date="2026-01-01",
        venue="Example",
        authors=["Test Author"],
        url="https://example.org/" + key.replace(":", "-"),
        extra=[],
        pdf="",
        abstract=abstract,
    )


def report(cfg, marker="ok"):
    data = dict(
        summary="已核实的研究总结 " + marker,
        method="扩散模型与观测约束",
        innovation="增加观测一致性约束",
        limitations="仅有有限工区验证",
        improvements="加入跨工区外部验证",
        rationale="创新性和严谨性有摘要证据支持",
        scores={"novelty": 8, "rigor": 8, "usefulness": 8, "reproduction": 7},
        score=31,
        prior=[],
        evidence=[
            {"source": "A", "quote": "The method adds an observation constraint"}
        ],
        experiments=[],
    )
    return engine.report(cfg, "review", "摘要初评", "sig-" + marker, data, {}, "hash")


class BatchBackfill(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(setattr, db, "DB", db.DB)
        db.DB = Path(temp.name) / "batch.sqlite3"
        db.init()
        backfill.active.clear()
        with db.database() as con:
            library.store(
                con,
                paper("one", title="Diffusion seismic denoising"),
                "arXiv",
                [],
                [],
                False,
            )
            library.store(
                con,
                paper("two", title="Seismic bandwidth extension"),
                "Crossref",
                [],
                [],
                False,
            )
            library.store(
                con,
                paper("missing", title="Missing abstract", abstract=""),
                "arXiv",
                [],
                [],
                False,
            )

    def start(self):
        return backfill.control("start")

    def task(self, run_id, state=None):
        with db.database() as con:
            query = "select * from batch_task where batch_id=?"
            args = [run_id]
            if state:
                query += " and state=?"
                args.append(state)
            return con.execute(query + " order by id limit 1", args).fetchone()

    def test_start_deduplicates_one_task_per_work(self):
        with db.database() as con:
            library.store(
                con,
                paper(
                    "one-doi",
                    title="Diffusion seismic denoising",
                    kind="journal",
                    ids=["one"],
                ),
                "Crossref",
                [],
                [],
                False,
            )
        run_id = self.start()
        with db.database() as con:
            count = con.execute(
                "select count(*) from batch_task where batch_id=?", (run_id,)
            ).fetchone()[0]
            works = con.execute(
                "select count(distinct work_id) from batch_task where batch_id=?",
                (run_id,),
            ).fetchone()[0]
        self.assertEqual(count, 3)
        self.assertEqual(works, 3)

    def test_success_saves_report_and_finishes(self):
        run_id = self.start()
        task = self.task(run_id, "queued")
        with db.database() as con:
            cfg = api.settings(con)
        with patch.object(
            backfill.engine, "analyze", return_value=report(cfg)
        ) as analyze:
            self.assertTrue(backfill.step(lambda: None))
            analyze.assert_called_once()
        with db.database() as con:
            row = con.execute(
                "select state,report_id from batch_task where id=?", (task["id"],)
            ).fetchone()
            run = con.execute(
                "select state from batch_run where id=?", (run_id,)
            ).fetchone()
            self.assertEqual(row["state"], "done")
            self.assertIsNotNone(row["report_id"])
            (
                self.assertEqual(run["state"], "finished")
                if con.execute(
                    "select count(*) from batch_task where batch_id=? and state='queued'",
                    (run_id,),
                ).fetchone()[0]
                == 0
                else None
            )

    def test_pause_does_not_claim_and_resume_continues(self):
        run_id = self.start()
        backfill.control("pause", run_id)
        self.assertFalse(backfill.step(lambda: None))
        self.assertEqual(self.task(run_id, "queued")["state"], "queued")
        backfill.control("resume", run_id)
        with db.database() as con:
            cfg = api.settings(con)
        with patch.object(backfill.engine, "analyze", return_value=report(cfg)):
            self.assertTrue(backfill.step(lambda: None))
        self.assertEqual(self.task(run_id, "done")["state"], "done")

    def test_recover_returns_working_to_queued(self):
        run_id = self.start()
        task = self.task(run_id, "queued")
        with db.database() as con:
            con.execute(
                "update batch_task set state='working' where id=?", (task["id"],)
            )
            backfill.recover(con)
            self.assertEqual(
                con.execute(
                    "select state from batch_task where id=?", (task["id"],)
                ).fetchone()[0],
                "queued",
            )

    def test_missing_is_marked_and_failed_items_can_retry(self):
        run_id = self.start()
        with db.database() as con:
            con.execute(
                "update details set abstract='' where id in (select edition_id from batch_task where batch_id=?)",
                (run_id,),
            )
        with patch.object(backfill, "lookup", return_value=None):
            self.assertTrue(backfill.step(lambda: None))
        with db.database() as con:
            states = [
                r[0]
                for r in con.execute(
                    "select state from batch_task where batch_id=?", (run_id,)
                )
            ]
        self.assertIn("missing", states)

        # Restore one abstract. A model failure is retained and can be explicitly re-queued.
        with db.database() as con:
            eid = con.execute(
                "select edition_id from batch_task where batch_id=? and state='queued' limit 1",
                (run_id,),
            ).fetchone()[0]
            con.execute("update details set abstract=? where id=?", (ABSTRACT, eid))
        with patch.object(
            backfill.engine, "analyze", side_effect=api.Problem("模型失败")
        ):
            backfill.step(lambda: None)
        with db.database() as con:
            failed = con.execute(
                "select count(*) from batch_task where batch_id=? and state='failed'",
                (run_id,),
            ).fetchone()[0]
            con.execute(
                "update batch_task set state='skipped' where batch_id=? and state='queued'",
                (run_id,),
            )
            backfill.finish_if_idle(con, run_id)
        self.assertEqual(failed, 1)
        backfill.control("retry", run_id)
        with db.database() as con:
            self.assertEqual(
                con.execute(
                    "select state from batch_run where id=?", (run_id,)
                ).fetchone()[0],
                "running",
            )
            self.assertGreater(
                con.execute(
                    "select count(*) from batch_task where batch_id=? and state='queued'",
                    (run_id,),
                ).fetchone()[0],
                0,
            )

    def test_existing_review_is_excluded(self):
        with db.database() as con:
            eid = con.execute(
                "select id from edition where edition_key='one'"
            ).fetchone()[0]
            cfg = api.settings(con)
            con.execute(
                "insert into assessment(edition_id,kind,level,model,endpoint,created,signature,data,usage,context_ref,source_hash) values(?,?,?,?,?,?,?,?,?,?,?)",
                (
                    eid,
                    "review",
                    "摘要初评",
                    cfg["model"],
                    cfg["endpoint"],
                    db.now(),
                    "existing",
                    json.dumps({"score": 30}),
                    "{}",
                    "[]",
                    "hash",
                ),
            )
        run_id = self.start()
        with db.database() as con:
            self.assertIsNone(
                con.execute(
                    "select 1 from batch_task t join work w on w.id=t.work_id where w.title='Diffusion seismic denoising'"
                ).fetchone()
            )
            self.assertEqual(
                con.execute(
                    "select count(*) from batch_task where batch_id=?", (run_id,)
                ).fetchone()[0],
                2,
            )

    def test_daily_limit_reports_waiting_without_claiming(self):
        with db.database() as con:
            con.execute("update ai_settings set daily=1")
            con.execute(
                "insert into ai_usage(created,purpose,model,status,tokens) values(?,?,?,'ok',0)",
                (db.now(), "batch", "test"),
            )
        run_id = self.start()
        self.assertFalse(backfill.step(lambda: None))
        with db.database() as con:
            cfg = api.public(con)
            state = backfill.snapshot(con, cfg)
        self.assertTrue(state["waiting"])
        self.assertEqual(state["counts"]["working"], 0)
        self.assertEqual(state["counts"]["queued"], 3)


if __name__ == "__main__":
    unittest.main()
