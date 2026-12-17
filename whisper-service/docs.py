"""Chat with your files: upload a document, then ask questions or get a summary.

Everything stays on this computer: text is extracted here and answers come from the local Ollama model.

Supported:  PDF, Word (.docx), Excel (.xlsx .xlsm .xls), CSV/TSV, PowerPoint (.pptx),
            and text files (txt, md, json, xml, html, sql, log, yaml, py, java, js, ...).
Env:        DOCS_MODEL (default: qwen2.5-coder:3b, already pulled by setup.sh; qwen2.5:3b writes nicer summaries)
            OLLAMA_URL (default http://127.0.0.1:11434)   DOCS_CTX (model context tokens, default 8192)
"""
import csv
import io
import json
import math
import os
import re
import time
import urllib.error
import urllib.request
import uuid
from collections import Counter
from pathlib import Path
from threading import Lock

from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel

router = APIRouter(prefix="/files", tags=["documents"])

MODEL = os.getenv("DOCS_MODEL", "qwen2.5-coder:3b")
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
NUM_CTX = int(os.getenv("DOCS_CTX", "8192"))
MAX_UPLOAD = 25 * 1024 * 1024          # 25 MB per file
CONTEXT_CHARS = 9000                   # how much document text goes into one question (~2.5k tokens)
CHUNK, OVERLAP = 1200, 200
STORE = Path(os.getenv("DOCS_STORE", Path(__file__).with_name("doc_store")))
STORE.mkdir(exist_ok=True)

TEXT_EXT = {".txt", ".md", ".markdown", ".json", ".xml", ".html", ".htm", ".sql", ".log", ".yaml", ".yml",
            ".ini", ".cfg", ".conf", ".properties", ".py", ".java", ".js", ".jsx", ".ts", ".tsx", ".css",
            ".sh", ".rtf", ".tex", ".srt", ".vtt"}

_docs: dict[str, dict] = {}
_lock = Lock()


# ---------------------------------------------------------------- extraction
def _pdf(data: bytes):
    from pypdf import PdfReader
    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted:
        try:
            reader.decrypt("")
        except Exception:
            raise HTTPException(400, "This PDF is password-protected.")
    pages = [(p.extract_text() or "").strip() for p in reader.pages]
    text = "\n\n".join(f"[Page {i + 1}]\n{t}" for i, t in enumerate(pages) if t)
    return text, len(pages)


def _docx(data: bytes):
    import docx
    d = docx.Document(io.BytesIO(data))
    parts = [p.text for p in d.paragraphs if p.text.strip()]
    for t in d.tables:
        for row in t.rows:
            cells = [c.text.strip() for c in row.cells]
            if any(cells):
                parts.append(" | ".join(cells))
    return "\n".join(parts), None


def _rows_to_text(title, rows, limit=5000):
    out, n = [f"[Sheet: {title}]"], 0
    for row in rows:
        vals = ["" if v is None else str(v).strip() for v in row]
        if any(vals):
            out.append(" | ".join(vals))
            n += 1
            if n >= limit:
                out.append(f"... (more rows not shown, first {limit} kept)")
                break
    return "\n".join(out), n


def _xlsx(data: bytes):
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    parts = [_rows_to_text(ws.title, ws.iter_rows(values_only=True))[0] for ws in wb.worksheets]
    return "\n\n".join(parts), len(wb.worksheets)


def _xls(data: bytes):
    import xlrd
    wb = xlrd.open_workbook(file_contents=data)
    parts = [_rows_to_text(s.name, (s.row_values(r) for r in range(s.nrows)))[0] for s in wb.sheets()]
    return "\n\n".join(parts), wb.nsheets


def _csv(data: bytes, ext: str):
    text = _decode(data)
    delim = "\t" if ext == ".tsv" else (csv.Sniffer().sniff(text[:4096]).delimiter if text.strip() else ",")
    return _rows_to_text("data", csv.reader(io.StringIO(text), delimiter=delim))[0], None


def _pptx(data: bytes):
    from pptx import Presentation
    prs = Presentation(io.BytesIO(data))
    slides = []
    for i, slide in enumerate(prs.slides, 1):
        lines = []
        for shape in slide.shapes:
            if shape.has_text_frame:
                lines += [p.text for p in shape.text_frame.paragraphs if p.text.strip()]
            if getattr(shape, "has_table", False) and shape.has_table:
                for row in shape.table.rows:
                    lines.append(" | ".join(c.text for c in row.cells))
        if lines:
            slides.append(f"[Slide {i}]\n" + "\n".join(lines))
    return "\n\n".join(slides), len(prs.slides)


def _decode(data: bytes) -> str:
    for enc in ("utf-8-sig", "utf-16", "cp1252"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1", errors="replace")


def _html_to_text(t: str) -> str:
    t = re.sub(r"(?is)<(script|style).*?</\1>", " ", t)
    t = re.sub(r"(?s)<[^>]+>", " ", t)
    return re.sub(r"[ \t]+", " ", t)


def extract(name: str, data: bytes):
    ext = Path(name).suffix.lower()
    try:
        if ext == ".pdf":
            text, pages = _pdf(data)
        elif ext == ".docx":
            text, pages = _docx(data)
        elif ext in (".xlsx", ".xlsm"):
            text, pages = _xlsx(data)
        elif ext == ".xls":
            text, pages = _xls(data)
        elif ext in (".csv", ".tsv"):
            text, pages = _csv(data, ext)
        elif ext == ".pptx":
            text, pages = _pptx(data)
        elif ext in (".doc", ".ppt"):
            raise HTTPException(415, f"Old {ext} files are not supported. Save it as .{ext[1:]}x and upload again.")
        elif ext in TEXT_EXT or not ext:
            text, pages = _decode(data), None
            if ext in (".html", ".htm"):
                text = _html_to_text(text)
        else:
            # Unknown type: accept it if it is really text, refuse binaries (images, zips, ...).
            if b"\x00" in data[:4096]:
                raise HTTPException(415, f"{ext} files can't be read. Try PDF, Word, Excel, CSV, PowerPoint or a text file.")
            text, pages = _decode(data), None
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, f"Could not read this file ({type(exc).__name__}). Is it damaged?") from exc
    text = re.sub(r"\n{3,}", "\n\n", (text or "").replace("\r", "")).strip()
    if not text:
        msg = "No text found in this file."
        if ext == ".pdf":
            msg += " It looks like a scanned PDF (only images); scanned pages can't be read yet."
        raise HTTPException(422, msg)
    return text, pages


# ---------------------------------------------------------------- storage
def _save(doc):
    (STORE / f"{doc['id']}.json").write_text(json.dumps(doc), encoding="utf-8")


def _load_all():
    for f in STORE.glob("*.json"):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
            d["chunks"] = _chunk(d["text"])
            _docs[d["id"]] = d
        except Exception:
            continue


def _chunk(text: str):
    chunks, i = [], 0
    while i < len(text):
        end = min(len(text), i + CHUNK)
        if end < len(text):                      # try to cut at a paragraph or sentence end
            cut = max(text.rfind("\n", i + CHUNK // 2, end), text.rfind(". ", i + CHUNK // 2, end))
            if cut > i:
                end = cut + 1
        chunks.append(text[i:end].strip())
        if end >= len(text):
            break
        i = max(end - OVERLAP, i + 1)
    return [c for c in chunks if c]


def _public(d):
    return {k: d[k] for k in ("id", "name", "type", "chars", "pages", "uploadedAt")} | {
        "preview": d["text"][:200]}


_load_all()


# ---------------------------------------------------------------- retrieval (BM25)
_WORD = re.compile(r"[\w\u0900-\u0dff]+", re.UNICODE)
_STOP = set("a an the of to in on for and or is are was were be by with as at from that this these those it its "
            "what which who whom how why when where do does did can could should would will about into than then "
            "there their them they i me my we our you your he she his her not no yes please tell give show list "
            "file document doc pdf".split())


def _terms(s):
    return [w for w in _WORD.findall(s.lower()) if w not in _STOP and len(w) > 1]


def _rank(question, chunks):
    q = _terms(question)
    if not q:
        return list(range(len(chunks)))
    docs = [Counter(_terms(c)) for c in chunks]
    n = len(docs)
    avg = sum(sum(d.values()) for d in docs) / max(1, n)
    df = Counter(t for d in docs for t in set(d))
    scores = []
    for i, d in enumerate(docs):
        length = sum(d.values()) or 1
        s = 0.0
        for t in q:
            if t in d:
                idf = math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5))
                s += idf * d[t] * 2.2 / (d[t] + 1.2 * (0.25 + 0.75 * length / avg))
        scores.append(s)
    return sorted(range(n), key=lambda i: -scores[i])


_SUMMARY = re.compile(r"\b(summar\w*|overview|outline|gist|tl;?dr|about|main points?|key points?|explain (the|this) (file|doc\w*|pdf))\b", re.I)


def _context(question, docs):
    """Pick the parts of the files that best answer the question, within the size budget."""
    budget = CONTEXT_CHARS
    total = sum(len(d["text"]) for d in docs)
    if total <= budget:                                         # small files: send everything
        return [(d, d["text"]) for d in docs], "full"
    picked = []
    if _SUMMARY.search(question):                               # summary of big files: spread across the doc
        per_doc = budget // len(docs)
        for d in docs:
            ch = d["chunks"]
            k = max(1, per_doc // CHUNK)
            idx = sorted({round(j * (len(ch) - 1) / max(1, k - 1)) for j in range(k)}) if len(ch) > 1 else [0]
            picked += [(d, ch[i]) for i in idx]
        return picked, "sampled"
    pool = [(d, c) for d in docs for c in d["chunks"]]
    order = _rank(question, [c for _, c in pool])
    used = 0
    for i in order:
        d, c = pool[i]
        if used + len(c) > budget:
            break
        picked.append((d, c))
        used += len(c)
    return picked, "search"


def _ollama(messages):
    body = json.dumps({
        "model": MODEL, "stream": False, "messages": messages,
        "options": {"temperature": 0.2, "num_ctx": NUM_CTX, "num_predict": 700},
    }).encode()
    req = urllib.request.Request(f"{OLLAMA_URL}/api/chat", data=body, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=240) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")
        if e.code == 404 and "model" in detail:
            raise HTTPException(503, f"Ollama model '{MODEL}' is not installed. Run:  ollama pull {MODEL}")
        raise HTTPException(502, f"Ollama error {e.code}: {detail[:200]}")
    except (urllib.error.URLError, TimeoutError, ConnectionError):
        raise HTTPException(503, "Ollama is not running. Start it with:  ollama serve")


# ---------------------------------------------------------------- API
@router.post("")
def upload(file: UploadFile = File(...)):
    data = file.file.read(MAX_UPLOAD + 1)
    if not data:
        raise HTTPException(400, "The file is empty.")
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File is larger than 25 MB.")
    name = os.path.basename(file.filename or "file")
    started = time.time()
    text, pages = extract(name, data)
    doc = {"id": uuid.uuid4().hex[:12], "name": name, "type": Path(name).suffix.lower().lstrip(".") or "txt",
           "chars": len(text), "pages": pages, "uploadedAt": int(time.time() * 1000), "text": text}
    _save(doc)
    doc["chunks"] = _chunk(text)
    with _lock:
        _docs[doc["id"]] = doc
    return _public(doc) | {"ms": int((time.time() - started) * 1000)}


@router.get("")
def list_docs():
    return sorted((_public(d) for d in _docs.values()), key=lambda d: -d["uploadedAt"])


@router.delete("/{doc_id}")
def delete_doc(doc_id: str):
    with _lock:
        _docs.pop(doc_id, None)
    (STORE / f"{doc_id}.json").unlink(missing_ok=True)
    return {"deleted": doc_id}


class Turn(BaseModel):
    role: str
    content: str


class Ask(BaseModel):
    question: str
    ids: list[str]
    history: list[Turn] = []


@router.post("/ask")
def ask(req: Ask):
    q = req.question.strip()
    if not q:
        raise HTTPException(400, "Question is required.")
    docs = [_docs[i] for i in req.ids if i in _docs]
    if not docs:
        raise HTTPException(404, "The file is no longer available. Upload it again.")

    parts, mode = _context(q, docs)
    context = "\n\n".join(f"--- From \"{d['name']}\" ---\n{c}" for d, c in parts)
    system = (
        "You are a helpful assistant that answers questions about the user's files.\n"
        "Use ONLY the file content below. If the answer is not in it, say you could not find it in the file.\n"
        "Answer in the same language as the question. Be clear and concise; use short bullet points ('- ') "
        "for lists and **bold** for key terms. Mention page/sheet/slide numbers when they are shown.\n"
        + ("Only parts of a long file are shown, spread across it; say so if the summary may be incomplete.\n"
           if mode == "sampled" else "")
        + "\nFILE CONTENT:\n" + context
    )
    history = [{"role": t.role, "content": t.content[:2000]} for t in req.history[-6:]
               if t.role in ("user", "assistant")]
    started = time.time()
    res = _ollama([{"role": "system", "content": system}, *history, {"role": "user", "content": q}])
    answer = (res.get("message") or {}).get("content", "").strip() or "I could not produce an answer."
    sources = [{"id": d["id"], "name": d["name"], "snippet": c[:220]} for d, c in parts[:4]]
    return {"answer": answer, "sources": sources, "mode": mode, "model": MODEL,
            "ms": int((time.time() - started) * 1000)}
