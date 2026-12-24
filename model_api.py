"""OpenAI-compatible streaming transport. Credentials stay in the worker."""

import base64
import ctypes
import json
import os
import time
import uuid
import re
from pathlib import Path
from urllib.parse import urlsplit
import requests
import db

GO = "https://opencode.ai/zen/go/v1/chat/completions"
MODEL = "deepseek-v4.1-flash"
AUTH_FILE = Path.home() / ".local/share/opencode/auth.json"


class Problem(ValueError):
    pass


class Deferred(Problem):
    """A background job was paused before dispatch and should be requeued."""


def protect(value, decrypt=False):
    """Windows DPAPI, user scope. No plaintext fallback."""

    class Blob(ctypes.Structure):
        _fields_ = [("size", ctypes.c_uint32), ("data", ctypes.c_void_p)]

    raw = base64.b64decode(value) if decrypt else value.encode()
    buffer = ctypes.create_string_buffer(raw)
    inp = Blob(len(raw), ctypes.addressof(buffer))
    out = Blob()
    api = ctypes.windll.crypt32
    fn = api.CryptUnprotectData if decrypt else api.CryptProtectData
    if not fn(ctypes.byref(inp), None, None, None, None, 1, ctypes.byref(out)):
        raise Problem("无法使用 Windows 用户凭据保护，请重新设置密钥")
    try:
        result = ctypes.string_at(out.data, out.size)
        return result.decode() if decrypt else base64.b64encode(result).decode()
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(out.data))


def address(raw):
    s = raw.strip().rstrip("/")
    u = urlsplit(s)
    if (
        not u.hostname
        or u.username is not None
        or u.password is not None
        or u.query
        or u.fragment
        or "\\" in s
        or re.search(r"\s", s)
        or (
            u.scheme != "https"
            and not (
                u.scheme == "http" and u.hostname in ["localhost", "127.0.0.1", "::1"]
            )
        )
    ):
        raise Problem("请填写 HTTPS 或本机 HTTP 地址，不含密钥、查询参数或片段")
    return s if s.endswith("/chat/completions") else s + "/chat/completions"


def key(cfg):
    if cfg["auth"] == "none":
        return ""
    if cfg["auth"] == "go":
        if cfg["endpoint"] != GO:
            raise Problem("本机 OpenCode Go 凭据仅限官方 Go 接口")
        try:
            k = (
                os.environ.get("OPENCODE_GO_API_KEY")
                or json.loads(AUTH_FILE.read_text("utf8"))["opencode-go"]["key"]
            )
            if k:
                return k
        except Exception:
            pass
        raise Problem("本机未找到 OpenCode Go 凭据，请改用手动密钥")
    if not cfg["protected"]:
        raise Problem("请设置 API Key")
    return protect(cfg["protected"], True)


def settings(con):
    return dict(con.execute("select * from ai_settings").fetchone())


def public(con):
    cfg = settings(con)
    cfg["stored"] = bool(cfg.pop("protected"))
    cfg["used"] = con.execute(
        "select count(*) from ai_usage where created>=? and purpose in ('auto','batch')",
        (db.now()[:10],),
    ).fetchone()[0]
    return cfg


def configure(b):
    url = address(b["endpoint"])
    model = b["model"].strip()
    if not model or len(model) > 160 or b["auth"] not in ("go", "custom", "none"):
        raise Problem("模型或认证方式无效")
    if b["auth"] == "go" and url != GO:
        raise Problem("自定义地址请改用独立密钥或无密钥模式")
    daily, threshold = int(b["daily"]), int(b["threshold"])
    if not (1 <= daily <= 500 and 1 <= threshold <= 100):
        raise Problem("请检查每日次数与高质量阈值")
    with db.database() as con:
        old = settings(con)
        secret = ""
        if b["auth"] == "custom":
            if b.get("key", "").strip():
                secret = protect(b["key"].strip())
            elif old["endpoint"] == url and old["auth"] == "custom":
                secret = old["protected"]
            if not secret:
                raise Problem("地址变更时请重新输入 API Key，旧密钥不会转发")
        con.execute(
            "update ai_settings set endpoint=?,model=?,auth=?,protected=?,enabled=?,daily=?,threshold=?,revision=revision+1",
            (url, model, b["auth"], secret, int(bool(b["enabled"])), daily, threshold),
        )
        return public(con)


def decode(response):
    if response.status_code != 200:
        code = response.status_code
        msg = {
            401: "密钥错误",
            403: "检查模型访问权限及工作区区域设置",
            404: "检查接口路径或模型名",
            402: "额度不足",
            429: "限流或额度用尽，请稍后重试",
            400: "接口不接受当前请求，请检查模型与参数",
        }.get(code, "模型服务异常")
        raise Problem(f"HTTP {code} · {msg}")
    if "event-stream" not in response.headers.get("content-type", "").lower():
        result = response.json()
        return result["choices"][0]["message"]["content"], result.get("usage") or {}
    chunks = []
    usage = {}
    completed = False
    start = time.monotonic()
    for line in response.iter_lines(chunk_size=256):
        if time.monotonic() - start > 200:
            raise Problem("模型响应超时")
        if not line.startswith(b"data:"):
            continue
        raw = line[5:].strip()
        if raw == b"[DONE]":
            completed = True
            break
        obj = json.loads(raw)
        if obj.get("error"):
            raise Problem("模型返回流式错误，请检查请求与额度")
        if obj.get("usage"):
            usage = obj["usage"]
        if obj.get("choices"):
            choice = obj["choices"][0]
            if choice.get("finish_reason") == "length":
                raise Problem("模型输出被截断，请重试")
            if choice.get("finish_reason") == "stop":
                completed = True
            chunks.append(choice.get("delta", {}).get("content") or "")
    if not completed:
        raise Problem("模型连接提前中断，请重试")
    return "".join(chunks), usage


def call(cfg, system, source, purpose, session):
    if address(cfg["endpoint"]) != cfg["endpoint"]:
        raise Problem("接口配置异常")
    headers = {"User-Agent": "ResearchPilot/0.5 (paper and source code analysis)"}
    secret = key(cfg)
    if secret:
        headers["Authorization"] = "Bearer " + secret
    body = dict(
        model=cfg["model"],
        stream=True,
        max_tokens=4200 if purpose != "test" else 300,
        messages=[
            dict(role="system", content=system),
            dict(role="user", content=source),
        ],
    )
    if urlsplit(cfg["endpoint"]).hostname == "opencode.ai":
        headers["x-opencode-session"] = str(
            uuid.uuid5(uuid.NAMESPACE_URL, "researchpilot/" + session)
        )
        if cfg["model"].startswith("deepseek-"):
            body["thinking"] = {"type": "disabled"}
    with db.database() as con:
        con.execute("begin immediate")
        current = public(con)
        if purpose == "batch":
            running = con.execute(
                """select 1 from batch_run r join batch_task t on t.batch_id=r.id
                where r.state='running' and t.state='working' and t.id=?""",
                (cfg["task_id"],),
            ).fetchone()
            if (
                not running
                or current["used"] >= current["daily"]
                or cfg["revision"] != current["revision"]
            ):
                raise Deferred("批量任务暂停，等待继续")
        if cfg["revision"] != current["revision"]:
            raise Problem("模型配置已变更，请重新确认")
        if purpose == "auto" and (
            not current["enabled"] or current["used"] >= current["daily"]
        ):
            raise Problem("自动总结已暂停或已达当天上限")
        attempt = con.execute(
            "insert into ai_usage(created,purpose,model,status) values(?,?,?,'running')",
            (db.now(), purpose, cfg["model"]),
        ).lastrowid
    status = "failed"
    tokens = None
    try:
        with requests.post(
            cfg["endpoint"],
            headers=headers,
            json=body,
            allow_redirects=False,
            stream=True,
            timeout=(12, 90),
        ) as r:
            text, usage = decode(r)
        text = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", text.strip(), flags=re.I)
        obj = json.loads(text)
        if not isinstance(obj, dict):
            raise Problem("模型没有生成 JSON 对象")
        tokens = usage.get("total_tokens")
        status = "ok"
        return obj, {k: v for k, v in usage.items() if isinstance(v, int)}
    except Problem:
        raise
    except requests.RequestException as e:
        raise Problem(
            f"网络连接失败（{type(e).__name__}），请检查地址、网络或代理"
        ) from None
    except Exception:
        raise Problem(
            "无法解析模型回复，请使用支持 JSON 文本输出的 Chat Completions 模型"
        ) from None
    finally:
        with db.database() as con:
            con.execute(
                "update ai_usage set status=?,tokens=? where id=?",
                (status, tokens, attempt),
            )
