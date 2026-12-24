-- ResearchPilot 的核心关系示例，供评审和内存测试。省略全文索引、任务租约与 UI 偏好。
PRAGMA foreign_keys = ON;
CREATE TABLE project (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  cloud_mode TEXT NOT NULL DEFAULT 'local' CHECK(cloud_mode IN ('local','review','scoped')),
  policy_json TEXT NOT NULL DEFAULT '{}', policy_revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE work (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL,
  merged_into INTEGER REFERENCES work(id), CHECK (merged_into IS NULL OR merged_into <> id)
);
CREATE TABLE edition (
  id INTEGER PRIMARY KEY, work_id INTEGER NOT NULL REFERENCES work(id),
  kind TEXT NOT NULL CHECK(kind IN ('preprint','accepted','journal','conference','unknown')),
  edition_key TEXT NOT NULL UNIQUE, public_date TEXT, venue TEXT, url TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','corrected','retracted','review')),
  UNIQUE(work_id,id)
);
-- edition_key 如 arxiv:example:v2 或 doi:example:vor。跨版本家族标识与具体版本分开。
CREATE TABLE work_identifier (
  namespace TEXT NOT NULL, external_id TEXT NOT NULL, work_id INTEGER NOT NULL REFERENCES work(id),
  PRIMARY KEY(namespace,external_id)
);
CREATE TABLE observation (
  id INTEGER PRIMARY KEY, provider TEXT NOT NULL, provider_key TEXT NOT NULL, observed_at TEXT NOT NULL,
  digest TEXT NOT NULL, raw_ref TEXT NOT NULL, UNIQUE(provider,provider_key,digest)
);
CREATE TABLE observation_match (
  observation_id INTEGER REFERENCES observation(id) NOT NULL, edition_id INTEGER REFERENCES edition(id) NOT NULL,
  basis TEXT NOT NULL, PRIMARY KEY(observation_id,edition_id)
);
CREATE TABLE resource (
  id INTEGER PRIMARY KEY, edition_id INTEGER NOT NULL REFERENCES edition(id),
  url TEXT NOT NULL, role TEXT NOT NULL, evidence TEXT, license TEXT,
  checked_at TEXT, availability TEXT, UNIQUE(edition_id,url)
);
-- project_id 为空仅用于公开论文。个人获取的受限全文使用项目内的私有副本。
CREATE TABLE snapshot (
  id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES project(id), edition_id INTEGER REFERENCES edition(id),
  source_kind TEXT NOT NULL, locator TEXT NOT NULL, revision TEXT NOT NULL, digest TEXT NOT NULL,
  captured_at TEXT NOT NULL, CHECK(project_id IS NOT NULL OR edition_id IS NOT NULL)
);
CREATE UNIQUE INDEX snapshot_identity ON snapshot(
  coalesce(project_id,-1), coalesce(edition_id,-1), source_kind, locator, revision, digest
);
CREATE TABLE evidence (
  id INTEGER PRIMARY KEY, snapshot_id INTEGER NOT NULL REFERENCES snapshot(id),
  anchor TEXT NOT NULL, excerpt TEXT, UNIQUE(snapshot_id,anchor)
);
CREATE TABLE reading (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES project(id),
  edition_id INTEGER NOT NULL REFERENCES edition(id), action TEXT NOT NULL,
  note TEXT, anchor TEXT, created_at TEXT NOT NULL
);
-- 研究条目的每次修订保留旧值，payload 由应用按类型校验。
CREATE TABLE entry (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES project(id),
  kind TEXT NOT NULL CHECK(kind IN ('goal','contribution','observation','interpretation','hypothesis','experiment','decision','review')),
  identity_key TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL,
  state TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(project_id,kind,identity_key,revision), UNIQUE(project_id,id)
);
CREATE TABLE citation (
  entry_id INTEGER NOT NULL REFERENCES entry(id), evidence_id INTEGER NOT NULL REFERENCES evidence(id),
  role TEXT NOT NULL CHECK(role IN ('supports','contradicts','context')),
  PRIMARY KEY(entry_id,evidence_id,role)
);
CREATE TRIGGER scope_citation BEFORE INSERT ON citation
WHEN EXISTS (
  SELECT 1 FROM evidence e JOIN snapshot s ON s.id=e.snapshot_id JOIN entry t ON t.id=NEW.entry_id
  WHERE e.id=NEW.evidence_id AND s.project_id IS NOT NULL AND s.project_id<>t.project_id
) BEGIN SELECT RAISE(ABORT,'private evidence belongs to another project'); END;
-- 已绑定的证据不原地换项目或来源。纠错时新建修订并重新关联。
CREATE TRIGGER immutable_citation BEFORE UPDATE ON citation
BEGIN SELECT RAISE(ABORT,'replace the citation instead'); END;
CREATE TRIGGER immutable_evidence_source BEFORE UPDATE OF snapshot_id ON evidence
BEGIN SELECT RAISE(ABORT,'create a new evidence record'); END;
CREATE TRIGGER immutable_snapshot_scope BEFORE UPDATE OF project_id ON snapshot
BEGIN SELECT RAISE(ABORT,'create a new snapshot'); END;
CREATE TRIGGER immutable_entry_scope BEFORE UPDATE OF project_id ON entry
BEGIN SELECT RAISE(ABORT,'create a new entry'); END;
CREATE TABLE entry_link (
  project_id INTEGER NOT NULL, src INTEGER NOT NULL, dst INTEGER NOT NULL, relation TEXT NOT NULL,
  PRIMARY KEY(project_id,src,dst,relation), CHECK(src<>dst),
  FOREIGN KEY(project_id,src) REFERENCES entry(project_id,id),
  FOREIGN KEY(project_id,dst) REFERENCES entry(project_id,id)
);
-- 个人版的推荐历史全局去重，命中多个方向或订阅时合并理由。
CREATE TABLE event (
  id INTEGER PRIMARY KEY, work_id INTEGER NOT NULL REFERENCES work(id),
  edition_id INTEGER NOT NULL, kind TEXT NOT NULL, change_key TEXT NOT NULL,
  reasons TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(work_id,kind,change_key),
  FOREIGN KEY(work_id,edition_id) REFERENCES edition(work_id,id)
);
-- kind=new 时 change_key 恒为 first。不同渠道的重试复用同一事件。
CREATE UNIQUE INDEX first_recommendation ON event(work_id) WHERE kind='new';
CREATE TABLE inbox (
  event_id INTEGER PRIMARY KEY REFERENCES event(id),
  route TEXT NOT NULL CHECK(route IN ('priority','digest')),
  batch_key TEXT, visible_at TEXT NOT NULL, read_at TEXT, archived_at TEXT
);
CREATE TABLE checkpoint (
  source TEXT NOT NULL, query_fingerprint TEXT NOT NULL, completed_until TEXT NOT NULL,
  PRIMARY KEY(source,query_fingerprint)
);
CREATE TABLE model_run (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES project(id),
  purpose TEXT NOT NULL, policy_revision INTEGER NOT NULL, model TEXT NOT NULL,
  prompt_version TEXT NOT NULL, input_digest TEXT NOT NULL, decision TEXT NOT NULL,
  usage_json TEXT, created_at TEXT NOT NULL
);
