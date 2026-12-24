"""Normalized public metadata. Private material never enters the adapters."""

import re
import html
import xml.etree.ElementTree as ET
import requests
import time
from urllib.parse import quote
from db import ROOT
import yaml

profile = yaml.safe_load((ROOT / "topics.example.yaml").read_text("utf8"))["profiles"][
    "seismic_diffusion"
]


def clean(txt):
    return " ".join(html.unescape(re.sub("<[^>]*>", " ", txt or "")).split())


def norm(txt):
    return re.sub(r"[\W_]+", "", txt.casefold())


def first(x):
    return (x or [""])[0]


def doi(x):
    return re.sub(r"^(https?://(dx\.)?doi.org/|doi:\s*)", "", (x or "").strip().lower())


def cross(a):
    typ = a.get("type")
    kind = {"journal-article": "journal", "proceedings-article": "conference"}.get(
        typ, "unknown"
    )
    if typ == "posted-content" and a.get("subtype") == "preprint":
        kind = "preprint"
    refs = [
        doi(r["id"])
        for k, v in (a.get("relation") or {}).items()
        if k in ("is-preprint-of", "has-preprint", "is-version-of")
        for r in v
        if r.get("id-type") == "doi"
    ]
    date = (
        a.get("published-online") or a.get("published") or a.get("issued") or {}
    ).get("date-parts", [[]])[0]
    authors = [
        clean((p.get("given", "") + " " + p.get("family", "")) or p.get("name", ""))
        for p in a.get("author", [])
    ]
    d = doi(a["DOI"])
    return dict(
        title=clean(first(a.get("title"))),
        kind=kind,
        key=d,
        ids=[d, *refs],
        date="-".join(str(n).zfill(2) for n in date if n),
        authors=authors,
        venue=first(a.get("container-title")),
        url="https://doi.org/" + d,
        abstract=clean(a.get("abstract")),
        pdf="",
        extra=a.get("ISSN", []) + [p.get("ORCID", "") for p in a.get("author", [])],
    )


def alex(a):
    loc = a.get("primary_location") or {}
    source = loc.get("source") or {}
    authors = a.get("authorships") or []
    d = doi(a.get("doi"))
    key = d or a["id"]
    kind = "unknown"
    if a.get("type") == "preprint" or d.startswith("10.48550/arxiv."):
        kind = "preprint"
    elif source.get("type") in ("journal", "conference") and a.get("type") in (
        "article",
        "proceedings-article",
    ):
        kind = source["type"]
    if d.startswith("10.48550/arxiv."):
        key = "arxiv:" + d.split("arxiv.")[-1]
    idx = a.get("abstract_inverted_index") or {}
    abstract = " ".join(
        w for _, w in sorted((i, w) for w, positions in idx.items() for i in positions)
    )
    return dict(
        title=clean(a.get("title")),
        kind=kind,
        key=key,
        ids=list(filter(None, [key, d, a["id"]])),
        date=a.get("publication_date") or "",
        authors=[p["author"].get("display_name") or "" for p in authors],
        venue=source.get("display_name") or "",
        url="https://doi.org/" + d if d else (loc.get("landing_page_url") or a["id"]),
        abstract=abstract,
        pdf=(a.get("best_oa_location") or {}).get("pdf_url") or "",
        extra=(source.get("issn") or [])
        + [
            (p["author"].get("orcid") or "") + " " + (p["author"].get("id") or "")
            for p in authors
        ],
    )


def arxiv(entry):
    def t(k):
        return clean(entry.findtext("{*}" + k))

    v = t("id").split("/abs/")[-1].lower()
    family = re.sub(r"v\d+$", "", v)
    return dict(
        title=t("title"),
        kind="preprint",
        key="arxiv:" + v,
        ids=list(
            filter(None, ["arxiv:" + family, "10.48550/arxiv." + family, doi(t("doi"))])
        ),
        date=t("updated")[:10],
        authors=[clean(p.findtext("{*}name")) for p in entry.findall("{*}author")],
        venue="arXiv",
        url="https://arxiv.org/abs/" + v,
        abstract=t("summary"),
        pdf="https://arxiv.org/pdf/" + v,
        extra=[],
    )


def match(item, feed):
    title = norm(item["title"])
    if not title:
        return False
    i = feed["id"]
    if i <= 3:
        terms = profile["topics"][i - 1]["task_any"]
        if i == 3:
            # "Denoising diffusion probabilistic model" describes a model family.
            title = re.sub(r"(?<!seismic)denoisingdiffusion", "diffusion", title)
        return ("seismic" in title or "地震" in title or "seismogram" in title) and any(
            norm(w) in title
            for w in terms + (["interpolation", "reconstruction"] if i == 1 else [])
        )
    return all(
        norm(w) in norm(item["title"] + " " + item["abstract"])
        for w in feed["query"].split()
    )


def reasons(item, watch):
    hits = []
    for w in watch:
        term = norm(w["term"])
        if not term:
            continue
        if w["kind"] == "author":
            candidates = item["authors"]
            if any(
                term in (norm(x), norm(" ".join(x.split()[::-1]))) for x in candidates
            ) or any(term in norm(x) for x in item["extra"] if "http" in x):
                hits.append(w["term"])
        elif term == norm(item["venue"]) or term in [norm(x) for x in item["extra"]]:
            hits.append(w["term"])
    return hits


def request(url, params):
    r = requests.get(
        url,
        params=params,
        headers={"User-Agent": "ResearchPilot/0.1 (personal research reader)"},
        timeout=(8, 32),
    )
    if r.status_code == 429:
        raise ValueError("请求配额用尽，稍后重试")
    if not r.ok:
        raise ValueError("HTTP " + str(r.status_code))
    return r


last_arxiv = 0


def fetch(provider, q, start, stop, cursor="", manual=False):
    global last_arxiv
    # Broad historical searches are deliberately ranked and bounded. Incremental
    # queries page through a frozen interval and retain the next cursor on failure.
    if provider == "Crossref":
        params = {
            "query.title": q,
            "rows": 60,
            "filter": f"from-pub-date:{start},until-pub-date:{stop},type:journal-article,type:proceedings-article,type:posted-content",
        }
        if not manual:
            params["filter"] = params["filter"].replace("pub-date", "index-date")
            params["cursor"] = cursor or "*"
        if doi(q).startswith("10."):
            a = request(
                "https://api.crossref.org/works/" + quote(doi(q), safe="/"), {}
            ).json()["message"]
            return [cross(a)], ""
        msg = request("https://api.crossref.org/works", params).json()["message"]
        data = msg["items"]
        return [cross(a) for a in data], (
            msg.get("next-cursor", "") if len(data) == 60 else ""
        )
    if provider == "OpenAlex":
        params = {
            "filter": "title.search:"
            + " AND ".join(q.split())
            + f",from_publication_date:{start},to_publication_date:{stop}",
            "per_page": 60,
            "select": "id,title,type,publication_date,authorships,primary_location,abstract_inverted_index,best_oa_location,doi",
        }
        if not manual:
            params["cursor"] = cursor or "*"
        msg = request("https://api.openalex.org/works", params).json()
        return [alex(a) for a in msg["results"]], (
            (msg["meta"].get("next_cursor") or "") if len(msg["results"]) == 60 else ""
        )
    time.sleep(max(0, last_arxiv + 3.2 - time.monotonic()))
    last_arxiv = time.monotonic()
    query = " AND ".join("ti:" + t for t in q.split())
    if not manual:
        query += (
            " AND submittedDate:["
            + start.replace("-", "")
            + "0000 TO "
            + stop.replace("-", "")
            + "2359]"
        )
    params = {
        "search_query": query,
        "start": int(cursor or 0),
        "max_results": 60,
        "sortBy": "lastUpdatedDate",
        "sortOrder": "descending",
    }
    if q.lower().startswith("arxiv:"):
        params = {"id_list": q.split(":")[-1].strip()}
    root = ET.fromstring(request("https://export.arxiv.org/api/query", params).content)
    data = [arxiv(a) for a in root.findall("{*}entry")]
    if data and data[0]["title"] == "Error":
        raise ValueError("arXiv 查询暂不可用")
    return data, str(int(cursor or 0) + 60) if len(data) == 60 else ""
