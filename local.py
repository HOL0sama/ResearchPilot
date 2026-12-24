"""Read-only project capture. Binary datasets and unselected changes stay out."""

import hashlib
import os
import re
import subprocess
import time
import secrets
from pathlib import Path
from db import database, rows, now

SKIP = {
    ".git",
    ".venv",
    "venv",
    "node_modules",
    "dist",
    "build",
    "__pycache__",
    "checkpoints",
    "weights",
    "vendor",
}
TEXT = set(
    ".py .ipynb .m .r .jl .c .cpp .h .cu .toml .ini .cfg .sh .ps1 .rs .txt .md .markdown .tex .yaml .yml .json .ts .tsx .js .java .go .f .f90".split()
)
DOC = {".md", ".markdown", ".pdf"}
CACHE = {}
changes = {}


def allowed(name):
    p = Path(name)
    return not (
        p.is_absolute()
        or ".." in p.parts
        or any(x.lower() in SKIP or x.startswith(".") for x in p.parts)
        or re.search(
            r"credential|password|secret|token|private.key|api.key|\.env\b", name, re.I
        )
    )


def git(root, *args, raw=False, optional=False):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0", GIT_NO_LAZY_FETCH="1")
    r = subprocess.run(
        [
            "git",
            "-c",
            "core.quotePath=false",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "diff.external=",
            "-C",
            str(root),
            *args,
        ],
        capture_output=True,
        timeout=28,
        env=env,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if r.returncode and not optional:
        raise ValueError(
            "Git 读取失败，确认仓库路径和分支。"
            + r.stderr.decode("utf8", "replace")[:240]
        )
    return r.stdout if raw else r.stdout.decode("utf8", "replace")


def parse_document(blob, ext):
    if ext == ".pdf":
        import pymupdf

        with pymupdf.open(stream=blob, filetype="pdf") as doc:
            if doc.needs_pass:
                raise ValueError("PDF 已加密")
            pages = [(f"第 {i+1} 页", p.get_text().strip()) for i, p in enumerate(doc)]
            if not any(t for _, t in pages):
                raise ValueError("没有文本层，请先做 OCR")
            return pages
    try:
        text = blob.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = blob.decode("gb18030", "replace")
    lines = text.splitlines()
    return [
        (f"L{i+1}–{min(len(lines),i+60)}", "\n".join(lines[i : i + 60]))
        for i in range(0, len(lines), 60)
    ]


def scan(project, path, mode, branch="", limit=30):
    if not path.strip():
        raise ValueError("请填写完整路径")
    root = Path(path.strip().strip('"')).expanduser()
    if not root.is_absolute() or str(root).startswith("\\\\"):
        raise ValueError("请选择本机的绝对路径")
    root = root.resolve(strict=True)
    if mode not in ("git", "docs"):
        raise ValueError("未知来源类型")
    items = []
    warnings = []
    with database() as db:
        known = {
            (r["locator"], r["revision"], r["digest"])
            for r in rows(
                db,
                "select locator,revision,digest from snapshot where project_id=?",
                project,
            )
        }

    def add(kind, loc, rev, parts, checked=True, title="", digest=""):
        if not parts:
            return
        digest = digest or hashlib.sha256(str(parts).encode()).hexdigest()
        if (loc, rev, digest) not in known:
            items.append(
                dict(
                    kind=kind,
                    loc=loc,
                    rev=rev,
                    parts=parts,
                    checked=checked,
                    title=title,
                    digest=digest,
                )
            )

    def file_item(p):
        if p.is_symlink() or p.is_junction() or not p.is_file():
            return
        if p.stat().st_size > 60 * 1024**2:
            raise ValueError("超过 60 MB")
        blob = p.read_bytes()
        sig = hashlib.sha256(blob).hexdigest()
        if (str(p), sig[:12], sig) in known:
            return
        add(
            "文档", str(p), sig[:12], parse_document(blob, p.suffix.lower()), digest=sig
        )

    if mode == "docs":
        branch = ""
        if any((p / ".git").exists() for p in [root, *root.parents]):
            raise ValueError("仓库内资料请通过 Git 导入，以保留版本并保护未选改动")
        if root.is_file():
            if root.suffix.lower() not in DOC or not allowed(root.name):
                raise ValueError("请选择 PDF 或 Markdown 文档")
            file_item(root)
        else:
            count = 0
            for folder, dirs, files in os.walk(root):
                d = Path(folder)
                dirs[:] = [
                    n
                    for n in dirs
                    if allowed(n)
                    and not (d / n).is_junction()
                    and not (d / n).is_symlink()
                    and not (d / n / ".git").exists()
                ]
                for n in files:
                    if allowed(n) and Path(n).suffix.lower() in DOC:
                        if count >= 200:
                            raise ValueError("目录超过 200 份文档，请分子目录导入")
                        count += 1
                        try:
                            file_item(d / n)
                        except Exception as e:
                            warnings.append(n + " · " + str(e)[:100])
    else:
        if Path(git(root, "rev-parse", "--show-toplevel").strip()).resolve() != root:
            raise ValueError("请选择仓库根目录")
        branch = branch.strip() or "HEAD"
        if not re.fullmatch(r"[\w][\w./-]*", branch):
            raise ValueError("请检查分支名称")
        ref = "HEAD" if branch == "HEAD" else "refs/heads/" + branch
        head = git(root, "rev-parse", "--verify", ref, optional=True).strip()
        if not head and branch != "HEAD":
            raise ValueError("找不到本地分支")
        safe = ["--no-ext-diff", "--no-textconv", "--no-renames"]
        if head:
            log = git(
                root,
                "log",
                "--format=%H%x09%as%x09%an%x09%s",
                "-n",
                str(min(max(1, int(limit)), 200)),
                head,
            )
            for line in log.splitlines():
                sha, _, subject = line.partition("\t")
                if len(sha) != 40 and len(sha) != 64:
                    continue
                if any(k[0] == str(root) and k[1] == sha for k in known):
                    continue
                patch = git(
                    root,
                    "show",
                    *safe,
                    "--format=",
                    sha,
                    "--",
                    *["*" + x for x in sorted(TEXT)],
                )
                parts = [("提交", subject)]
                for block in re.split(r"(?m)^diff --git ", patch)[1:]:
                    name = block.split("\n", 1)[0].split(" b/")[-1]
                    if allowed(name):
                        parts.append(
                            (
                                name,
                                block[:40000]
                                + ("\n…已截断" if len(block) > 40000 else ""),
                            )
                        )
                    if len(parts) > 80:
                        warnings.append(sha[:10] + " 差异文件过多，仅取前 80 项")
                        break
                add("提交", str(root), sha, parts, title=subject.replace("\t", " · "))
            # Read tracked documentation directly from the committed tree.
            for line in git(root, "ls-tree", "-rl", "-z", head).split("\0"):
                meta, _, name = line.partition("\t")
                ext = Path(name).suffix.lower()
                if (
                    not name
                    or not allowed(name)
                    or ext not in DOC
                    or not meta.startswith("100")
                ):
                    continue
                try:
                    _, _, obj, size = meta.split()
                    if int(size) > 60 * 1024**2:
                        raise ValueError("超过 60 MB")
                    if not any(k[:2] == (str(root / name), obj) for k in known):
                        add(
                            "仓库文档",
                            str(root / name),
                            obj,
                            parse_document(
                                git(root, "cat-file", "blob", obj, raw=True), ext
                            ),
                            title=head[:10],
                        )
                except Exception as e:
                    warnings.append(name + " · " + str(e)[:100])
        if branch == "HEAD":
            for label, flags in [
                ("暂存区", ["--cached"]),
                ("工作树", []),
                ("新文件", None),
            ]:
                names = (
                    git(root, "ls-files", "--others", "--exclude-standard", "-z")
                    if flags is None
                    else git(root, "diff", *safe, *flags, "--name-only", "-z")
                )
                for name in names.split("\0"):
                    ext = Path(name).suffix.lower()
                    if not name or not allowed(name) or ext not in TEXT | DOC:
                        continue
                    p = root / name
                    if not p.resolve().is_relative_to(root) or p.is_symlink():
                        continue
                    try:
                        if p.exists() and p.stat().st_size > 5 * 1024**2:
                            raise ValueError("工作区文件超过 5 MB")
                        if flags is None or (ext == ".pdf" and p.exists()):
                            blob = (
                                git(root, "show", ":" + name, raw=True)
                                if flags
                                else p.read_bytes()
                            )
                            add(
                                label,
                                str(p),
                                head or "unborn",
                                parse_document(blob, ext),
                                False,
                            )
                        else:
                            diff = git(
                                root,
                                "--literal-pathspecs",
                                "diff",
                                *safe,
                                *flags,
                                "--",
                                name,
                            )
                            chunks = re.split(r"(?m)(?=^@@ )", diff)
                            for hunk in chunks[1:] or chunks:
                                add(
                                    label,
                                    str(p),
                                    head or "unborn",
                                    [(name, hunk)],
                                    False,
                                    hunk.split("\n")[0][:120],
                                )
                    except Exception as e:
                        warnings.append(name + " · " + str(e)[:100])
    token = secrets.token_urlsafe()
    for key, value in list(CACHE.items()):
        if value[0] < time.time() - 900:
            CACHE.pop(key, None)
    CACHE[token] = (time.time(), project, str(root), mode, branch, items, int(limit))
    return dict(
        token=token,
        warnings=warnings,
        items=[
            dict(
                kind=i["kind"],
                loc=i["loc"],
                rev=i["rev"],
                title=i["title"],
                checked=i["checked"],
                preview="\n".join(a + "\n" + b for a, b in i["parts"])[:6000],
            )
            for i in items
        ],
    )


def capture(project, token, selected):
    value = CACHE.pop(token, None)
    if not value or value[1] != project or value[0] < time.time() - 900:
        raise ValueError("预览已过期，请重新扫描")
    _, _, path, mode, branch, items, limit = value
    with database() as db:
        db.execute(
            "INSERT INTO source(project_id,path,mode,branch,updated,depth) VALUES(?,?,?,?,?,?) ON CONFLICT(project_id,path,branch) DO UPDATE SET updated=excluded.updated,depth=excluded.depth",
            (project, path, mode, branch, now(), limit),
        )
        count = 0
        for index in set(selected):
            i = items[index]
            snap = db.execute(
                "INSERT OR IGNORE INTO snapshot(project_id,source_kind,locator,revision,digest,captured_at) VALUES(?,?,?,?,?,?)",
                (project, i["kind"], i["loc"], i["rev"], i["digest"], now()),
            )
            if not snap.rowcount:
                continue
            count += 1
            for a, b in i["parts"]:
                eid = db.execute(
                    "INSERT INTO evidence(snapshot_id,anchor,excerpt) VALUES(?,?,?)",
                    (snap.lastrowid, a, b),
                ).lastrowid
                db.execute("INSERT INTO search(rowid,body) VALUES(?,?)", (eid, b))
        source = db.execute(
            "select id from source where project_id=? and path=? and branch=?",
            (project, path, branch),
        ).fetchone()
        changes.pop(str(source[0]), None)
        return count


def watch_sources(stop):
    """Check saved roots on startup and every 15 minutes. Never auto-import."""
    while not stop.is_set():
        with database() as db:
            sources = rows(
                db,
                "select * from source where project_id in (select id from project where not archived)",
            )
        for s in sources:
            if stop.is_set():
                return
            key = str(s["id"])
            try:
                result = scan(
                    s["project_id"], s["path"], s["mode"], s["branch"], s["depth"]
                )
                CACHE.pop(result["token"], None)
                n = len(result["items"])
                label = f"{n} 项变化待预览" if n else "暂无新增内容"
                if result["warnings"]:
                    label += " · 部分文件跳过"
                changes[key] = label
            except Exception:
                changes[key] = "检查失败，请核对路径后重新扫描"
        stop.wait(900)
