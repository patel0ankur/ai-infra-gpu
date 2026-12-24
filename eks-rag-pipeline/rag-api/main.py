"""rag-api: answers questions from the indexed documents, with numbered citations.

  question -> [cache?] -> rewrite into sub-queries (Qwen) -> per sub-query:
     hybrid search = S3 Vectors top-10 (meaning) + BM25 top-10 (exact words), fused with RRF
     -> rerank (GPU) -> best passages -> prompt -> Qwen (GPU) -> quote + answer [1][2]

Endpoints:  POST /v1/search  (retrieval + rerank only, no LLM)
            POST /v1/ask     (full RAG answer with citations)
            GET  /v1/stats   (corpus version, cache hits/misses)
            GET  /healthz, /readyz
Private: ClusterIP Service only. AWS access (QueryVectors, GetVectors, ListVectors) comes from EKS Pod Identity.
"""
import asyncio
import hashlib
import math
import os
import re
import socket
import time
from collections import Counter, OrderedDict

import boto3
import httpx
from fastapi import FastAPI, HTTPException, Response
from pydantic import BaseModel, Field

REGION = os.getenv("AWS_REGION", "us-east-1")
VECTOR_BUCKET = os.getenv("VECTOR_BUCKET", "rag-vectors")
INDEX = os.getenv("VECTOR_INDEX", "docs")
EMBEDDER = os.getenv("EMBEDDER_URL", "http://embedder.rag.svc.cluster.local:8000")
RERANKER = os.getenv("RERANKER_URL", "http://reranker.rag.svc.cluster.local:8000")
LLM = os.getenv("LLM_BASE_URL", "http://llm-gw.envoy-gateway-system.svc.cluster.local/v1")
EMBED_MODEL = os.getenv("EMBED_MODEL", "bge-small")
RERANK_MODEL = os.getenv("RERANK_MODEL", "bge-reranker")
LLM_MODEL = os.getenv("LLM_MODEL", "qwen2.5-3b-instruct")
MODELS_KEY = os.environ["VLLM_API_KEY"]            # embedder + reranker (Secret rag-models-key)
LLM_KEY = os.environ["LLM_API_KEY"]                # Qwen (Secret rag-llm-key)
# bge v1.5: short questions match passages better with this instruction in front.
QUERY_PREFIX = os.getenv("QUERY_PREFIX", "Represent this sentence for searching relevant passages: ")
RETRIEVE_K = int(os.getenv("RETRIEVE_K", "10"))
RERANK_N = int(os.getenv("RERANK_N", "3"))
MIN_RERANK_SCORE = float(os.getenv("MIN_RERANK_SCORE", "0.05"))
MAX_CONCURRENCY = int(os.getenv("MAX_CONCURRENCY", "16"))
HYBRID = os.getenv("HYBRID", "true") == "true"             # add BM25 keyword search to vector search
REWRITE = os.getenv("REWRITE", "true") == "true"           # split multi-hop questions into sub-queries
MAX_SUBQUERIES = int(os.getenv("MAX_SUBQUERIES", "3"))
PER_SUBQUERY = int(os.getenv("PER_SUBQUERY", "2"))         # best passages kept per sub-query
MAX_PASSAGES = int(os.getenv("MAX_PASSAGES", "4"))
CACHE_TTL_S = int(os.getenv("CACHE_TTL_S", "600"))
CACHE_SIZE = int(os.getenv("CACHE_SIZE", "1024"))
CORPUS_REFRESH_S = int(os.getenv("CORPUS_REFRESH_S", "60"))
NO_ANSWER = "I don't know: the documents don't say."
SYSTEM_PROMPT = (
    "You answer only from the numbered passages. First copy the sentence that answers the question, "
    "as Quote, with its passage number; if the answer needs two facts, copy both sentences. "
    "Then give the Answer in one sentence that states the facts from the quotes directly, with the passage "
    "numbers in square brackets. If no sentence answers the question, "
    f"write Quote: none and Answer: {NO_ANSWER}"
)
# Two worked examples (few-shot): small models copy a format much better than they follow a rule.
# "Quote, then answer" makes the model find the evidence first, and shows it to the reader.
EXAMPLE = "Passages:\n[1] (Shop - Hours) The shop opens at 9 and is closed on Sundays."
FEW_SHOT = [
    {"role": "user", "content": f"{EXAMPLE}\n\nQuestion: Is the shop open on Sunday?"},
    {"role": "assistant", "content": 'Quote: "The shop opens at 9 and is closed on Sundays." [1]\n'
                                     "Answer: No, the shop is closed on Sundays [1]."},
    {"role": "user", "content": f"{EXAMPLE}\n\nQuestion: Who owns the shop?"},
    {"role": "assistant", "content": f"Quote: none\nAnswer: {NO_ANSWER}"},
]
CITE = re.compile(r"\[(\d+)\]")

# Query rewriting: one question -> up to 3 short search queries (one hop each).
REWRITE_PROMPT = (
    "Rewrite the user's question as short search queries, one per line, no numbering. "
    "If answering needs a fact that depends on another fact (who, where, which), write one query per fact. "
    "If the question is simple, write it once, unchanged. At most 3 lines."
)
REWRITE_SHOT = [
    {"role": "user", "content": "Is the bakery next to Anna's office open on Sunday?"},
    {"role": "assistant", "content": "Where is Anna's office?\nWhich bakery is next to Anna's office?\nIs the bakery open on Sunday?"},
    {"role": "user", "content": "What time does Tom's dentist open on Friday?"},
    {"role": "assistant", "content": "Who is Tom's dentist?\nWhat are the dentist's opening hours on Friday?"},
    {"role": "user", "content": "How much is a large pizza?"},
    {"role": "assistant", "content": "How much is a large pizza?"},
]


def parse_reply(text):
    """'Quote: ...\nAnswer: ...' -> (quote, answer). Falls back to the whole reply as the answer."""
    quote, answer = None, text.strip()
    if "Answer:" in text:
        head, answer = text.split("Answer:", 1)
        quote = head.replace("Quote:", "", 1).strip() or None
        answer = answer.strip()
    if quote and quote.lower().startswith("none"):
        quote = None
    return quote, answer


class TTLCache:
    """Small in-memory LRU cache with expiry. Per Pod: 2 replicas = 2 caches (shared cache: Redis/ElastiCache)."""

    def __init__(self, size, ttl):
        self.size, self.ttl, self.data, self.hits, self.misses = size, ttl, OrderedDict(), 0, 0

    def get(self, key):
        item = self.data.get(key)
        if item and time.time() - item[0] < self.ttl:
            self.data.move_to_end(key)
            self.hits += 1
            return item[1]
        self.data.pop(key, None)
        self.misses += 1
        return None

    def put(self, key, value):
        self.data[key] = (time.time(), value)
        self.data.move_to_end(key)
        while len(self.data) > self.size:
            self.data.popitem(last=False)

    def clear(self):
        self.data.clear()


answers = TTLCache(CACHE_SIZE, CACHE_TTL_S)        # question -> full answer (cleared when documents change)
embeddings = TTLCache(CACHE_SIZE, 24 * 3600)       # query text -> 384 numbers (model fixed: safe to keep)
rewrites = TTLCache(CACHE_SIZE, 24 * 3600)         # question -> sub-queries

WORD = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
STOP = set("a an and are at be by can do does for from has have he her his how i in is it its me my of on or "
           "our she so that the their them there they this to was we what when where which who why will with "
           "you your".split())


def words(text):
    return [w for w in WORD.findall(text.lower()) if w not in STOP]


class BM25:
    """Keyword search (Okapi BM25) over all chunks: rewards exact, rare words like 'MC-4471' or 'xylitol'."""

    def __init__(self, chunks, k1=1.5, b=0.75):
        self.chunks, self.k1, self.b = chunks, k1, b
        self.docs = [Counter(words(f"{c['title']} {c['section']} {c['text']}")) for c in chunks]
        self.lens = [sum(d.values()) for d in self.docs]
        self.avg = sum(self.lens) / max(len(self.lens), 1)
        df = Counter(w for d in self.docs for w in d)
        n = len(self.docs)
        self.idf = {w: math.log(1 + (n - f + 0.5) / (f + 0.5)) for w, f in df.items()}

    def search(self, q, k):
        terms = words(q)
        scored = []
        for i, d in enumerate(self.docs):
            s = sum(self.idf[t] * d[t] * (self.k1 + 1) / (d[t] + self.k1 * (1 - self.b + self.b * self.lens[i] / self.avg))
                    for t in terms if t in d)
            if s > 0:
                scored.append((s, i))
        return [dict(self.chunks[i], bm25=round(s, 2)) for s, i in sorted(scored, reverse=True)[:k]]


corpus = {"version": None, "bm25": None, "chunks": 0, "loaded_at": None}


def load_chunks():
    out, token = [], None
    while True:
        kw = {"vectorBucketName": VECTOR_BUCKET, "indexName": INDEX, "returnMetadata": True}
        if token:
            kw["nextToken"] = token
        page = s3v.list_vectors(**kw)
        out += [{"key": v["key"], **v["metadata"]} for v in page.get("vectors", [])]
        token = page.get("nextToken")
        if not token:
            return out


async def refresh_corpus():
    """Rebuild BM25 when the index changes (the version is a hash of every key + etag)."""
    chunks = await asyncio.to_thread(load_chunks)
    version = hashlib.sha256("".join(sorted(f"{c['key']}:{c.get('etag')}" for c in chunks)).encode()).hexdigest()[:12]
    if version != corpus["version"]:
        corpus.update(version=version, bm25=BM25(chunks), chunks=len(chunks))
        answers.clear()                                # a document changed: old answers may be wrong
    corpus["loaded_at"] = time.strftime("%H:%M:%S")


async def refresher():
    while True:
        try:
            await refresh_corpus()
        except Exception:
            pass                                       # keep serving with the last good corpus
        await asyncio.sleep(CORPUS_REFRESH_S)


def rrf(*ranked_lists, k=60):
    """Reciprocal Rank Fusion: score = sum of 1/(60 + rank) over the lists a chunk appears in."""
    fused = {}
    for name, lst in ranked_lists:
        for rank, c in enumerate(lst, 1):
            item = fused.setdefault(c["key"], dict(c, via=[]))
            item.update({k2: v for k2, v in c.items() if k2 in ("similarity", "bm25")})
            item["via"].append(f"{name}#{rank}")
            item["rrf"] = item.get("rrf", 0) + 1 / (k + rank)
    return sorted(fused.values(), key=lambda c: c["rrf"], reverse=True)


POD = socket.gethostname()

s3v = boto3.client("s3vectors", region_name=REGION)
http = httpx.AsyncClient(timeout=60)
slots = asyncio.Semaphore(MAX_CONCURRENCY)
app = FastAPI(title="rag-api")


@app.on_event("startup")
async def start_refresher():
    asyncio.create_task(refresher())


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=1000)


# ------------------------------------------------------------------ pipeline stages
async def post(url, key, body):
    r = await http.post(url, json=body, headers={"Authorization": f"Bearer {key}"})
    r.raise_for_status()
    return r.json()


async def embed_query(q):
    cached = embeddings.get(q)
    if cached:
        return cached
    data = await post(f"{EMBEDDER}/v1/embeddings", MODELS_KEY, {"model": EMBED_MODEL, "input": [QUERY_PREFIX + q]})
    vector = data["data"][0]["embedding"]
    embeddings.put(q, vector)
    return vector


def query_vectors(vector):
    r = s3v.query_vectors(vectorBucketName=VECTOR_BUCKET, indexName=INDEX, topK=RETRIEVE_K,
                          queryVector={"float32": vector}, returnMetadata=True, returnDistance=True)
    return [{"key": v["key"], "similarity": round(1 - v["distance"], 3), **v["metadata"]} for v in r["vectors"]]


def passage(c):
    """Same enrichment as at indexing time: the title and section give the text its context."""
    return f"{c['title']} - {c['section']}: {c['text']}"


async def rerank(q, candidates):
    data = await post(f"{RERANKER}/v1/rerank", MODELS_KEY,
                      {"model": RERANK_MODEL, "query": q, "documents": [passage(c) for c in candidates]})
    for res in data["results"]:
        candidates[res["index"]]["rerank_score"] = round(res["relevance_score"], 3)
    return sorted(candidates, key=lambda c: c["rerank_score"], reverse=True)


async def retrieve(q):
    """Hybrid search for one query: vector top-10 + BM25 top-10, fused (RRF) to 10, then reranked."""
    t = {}
    t0 = time.perf_counter()
    vector = await embed_query(q)
    t["embed_ms"] = round((time.perf_counter() - t0) * 1000)
    t0 = time.perf_counter()
    vec = await asyncio.to_thread(query_vectors, vector)
    kw = corpus["bm25"].search(q, RETRIEVE_K) if HYBRID and corpus["bm25"] else []
    candidates = rrf(("vector", vec), ("keyword", kw))[:RETRIEVE_K]
    t["search_ms"] = round((time.perf_counter() - t0) * 1000)
    t0 = time.perf_counter()
    ranked = await rerank(q, candidates) if candidates else []
    t["rerank_ms"] = round((time.perf_counter() - t0) * 1000)
    return ranked, t


async def rewrite(q):
    """Multi-hop: ask Qwen to split the question into one search query per fact."""
    cached = rewrites.get(q)
    if cached:
        return cached
    out = await post(f"{LLM}/chat/completions", LLM_KEY, {
        "model": LLM_MODEL, "temperature": 0, "max_tokens": 80,
        "messages": [{"role": "system", "content": REWRITE_PROMPT}, *REWRITE_SHOT, {"role": "user", "content": q}]})
    lines = [l.strip(" -*0123456789.") for l in out["choices"][0]["message"]["content"].splitlines()]
    # The original question always goes first: a rewrite can drop a detail ("Milo"), never the question itself.
    subs = list(dict.fromkeys([q] + [l for l in lines if len(l) > 3]))[:MAX_SUBQUERIES]
    rewrites.put(q, subs)
    return subs


SENTENCE_END = re.compile(r"(?<!\bDr\.)(?<!\bMr\.)(?<!\bMrs\.)(?<!\bMs\.)(?<!\bSt\.)(?<=[.!?])\s+")


def best_sentence(text, query):
    """The sentence of a passage that shares the most words with the query ("Dr. Rivera" is not a sentence end)."""
    q = set(words(query))
    return max(SENTENCE_END.split(text), key=lambda sent: len(q & set(words(sent))))


def short(c):
    return {"key": c["key"], "source": c["source"], "section": c["section"], "via": c["via"],
            "similarity": c.get("similarity"), "bm25": c.get("bm25"), "rerank_score": c["rerank_score"]}


# ------------------------------------------------------------------ endpoints
@app.get("/healthz")
async def healthz():
    return {"status": "ok", "pod": POD}


@app.get("/readyz")
async def readyz(response: Response):
    """Ready only when the embedder, the reranker and the LLM all answer /v1/models."""
    checks = {"embedder": (EMBEDDER + "/v1/models", MODELS_KEY), "reranker": (RERANKER + "/v1/models", MODELS_KEY),
              "llm": (LLM + "/models", LLM_KEY)}
    status = {}
    for name, (url, key) in checks.items():
        try:
            r = await http.get(url, headers={"Authorization": f"Bearer {key}"}, timeout=3)
            status[name] = r.status_code == 200
        except httpx.HTTPError:
            status[name] = False
    if not all(status.values()):
        response.status_code = 503
    return {"ready": all(status.values()), **status}


@app.get("/v1/stats")
async def stats():
    return {"corpus": corpus | {"bm25": bool(corpus["bm25"])}, "pod": POD,
            "cache": {name: {"entries": len(c.data), "hits": c.hits, "misses": c.misses}
                      for name, c in (("answers", answers), ("embeddings", embeddings), ("rewrites", rewrites))}}


@app.post("/v1/search")
async def search(req: Question):
    """Retrieval only: the 10 nearest chunks, reordered by the reranker."""
    ranked, t = await retrieve(req.question)
    return {"question": req.question, "results": [short(c) for c in ranked], "timings": t}


@app.post("/v1/ask")
async def ask(req: Question):
    if slots.locked():
        raise HTTPException(status_code=503, detail="busy, retry shortly", headers={"Retry-After": "1"})
    async with slots:
        start = time.perf_counter()
        key = " ".join(req.question.lower().split())
        hit = answers.get(key)
        if hit:
            return hit | {"cache": "hit", "timings": {"total_ms": round((time.perf_counter() - start) * 1000)}, "pod": POD}
        t = {}
        try:
            t0 = time.perf_counter()
            subs = await rewrite(req.question) if REWRITE else [req.question]
            t["rewrite_ms"] = round((time.perf_counter() - t0) * 1000)
            # Iterative (multi-hop) retrieval: each later sub-query carries the best sentence found by the
            # previous one, e.g. "When does Milo's vet close on Saturday? Milo sees Dr. Rivera at the
            # Elm Street Vet Clinic ...", so hop 2 can search for the clinic by name.
            results, hops, carry = [], [], ""
            for sq in subs:
                query = f"{sq} {carry}".strip()
                ranked, _ = await retrieve(query)
                results.append((ranked, query))
                hops.append(query)
                top = [c for c in ranked if c["rerank_score"] >= MIN_RERANK_SCORE]
                carry = best_sentence(top[0]["text"], req.question) if top else carry
        except Exception as e:  # LLM rewrite, embedder, S3 Vectors or reranker
            raise HTTPException(status_code=502, detail=f"retrieval failed: {type(e).__name__}")
        t["retrieve_ms"] = round((time.perf_counter() - t0) * 1000) - t["rewrite_ms"]

        # Keep the best passages of EACH sub-query, so every hop is represented.
        best = {}
        for ranked, _ in results:
            for c in [c for c in ranked if c["rerank_score"] >= MIN_RERANK_SCORE][:PER_SUBQUERY if len(subs) > 1 else RERANK_N]:
                if c["key"] not in best or c["rerank_score"] > best[c["key"]]["rerank_score"]:
                    best[c["key"]] = c
        context = sorted(best.values(), key=lambda c: c["rerank_score"], reverse=True)[:MAX_PASSAGES]

        if not context:                                # grounding: no relevant passage -> no LLM call
            t["llm_ms"] = 0
            t["total_ms"] = round((time.perf_counter() - start) * 1000)
            reply = {"question": req.question, "answer": NO_ANSWER, "quote": None, "citations": [], "grounded": False,
                     "sub_queries": hops}
            answers.put(key, reply)
            return reply | {"cache": "miss", "timings": t, "pod": POD}

        passages = "\n\n".join(f"[{i}] ({c['title']} - {c['section']}) {c['text']}" for i, c in enumerate(context, 1))
        messages = [{"role": "system", "content": SYSTEM_PROMPT}, *FEW_SHOT,
                    {"role": "user", "content": f"Passages:\n{passages}\n\nQuestion: {req.question}"}]
        t0 = time.perf_counter()
        try:
            out = await post(f"{LLM}/chat/completions", LLM_KEY, {
                "model": LLM_MODEL, "temperature": 0, "max_tokens": 200,
                "messages": messages})
        except httpx.HTTPError as e:
            raise HTTPException(status_code=502, detail=f"LLM error: {type(e).__name__}")
        t["llm_ms"] = round((time.perf_counter() - t0) * 1000)
        t["total_ms"] = round((time.perf_counter() - start) * 1000)
        quote, answer = parse_reply(out["choices"][0]["message"]["content"])
        grounded = not answer.lower().startswith("i don't know")
        cited = {int(n) for n in CITE.findall(answer)} if grounded else set()
        reply = {
            "question": req.question,
            "answer": answer,
            "quote": quote,
            "citations": [{"n": i, "source": c["source"], "title": c["title"], "section": c["section"],
                           "key": c["key"], "rerank_score": c["rerank_score"]}
                          for i, c in enumerate(context, 1) if i in cited],   # only passages the answer cites
            "grounded": grounded,
            "sub_queries": hops,
            "prompt_tokens": out["usage"]["prompt_tokens"],
            "completion_tokens": out["usage"]["completion_tokens"],
        }
        answers.put(key, reply)
        return reply | {"cache": "miss", "timings": t, "pod": POD}
