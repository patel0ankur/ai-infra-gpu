"""rag-indexer: keeps the S3 Vectors index in sync with the documents bucket.

1. At start-up, reconcile: index every new or changed file, remove vectors of deleted files.
2. Then wait for S3 events (S3 -> EventBridge -> SQS) and re-index or remove one file per event.

Per file: parse -> chunk (one per "## " section, <= 200 tokens, ~30 overlap) -> enrich with
metadata -> embed on the GPU (vLLM embedder) -> PutVectors. Old chunks of the file are deleted.
No listening socket: the Pod only makes outbound calls.
"""
import json
import logging
import os
import re
import signal
import time
import urllib.request
from pathlib import Path

import boto3

REGION = os.environ.get("AWS_REGION", "us-east-1")
DOCS_BUCKET = os.environ["DOCS_BUCKET"]
QUEUE_URL = os.environ["QUEUE_URL"]
VECTOR_BUCKET = os.environ.get("VECTOR_BUCKET", "rag-vectors")
INDEX = os.environ.get("VECTOR_INDEX", "docs")
EMBEDDER = os.environ.get("EMBEDDER_URL", "http://embedder.rag.svc.cluster.local:8000")
MODEL = os.environ.get("EMBED_MODEL", "bge-small")
API_KEY = os.environ["VLLM_API_KEY"]
MAX_TOKENS = int(os.environ.get("CHUNK_MAX_TOKENS", "200"))
OVERLAP = int(os.environ.get("CHUNK_OVERLAP", "30"))
SUFFIXES = (".txt", ".md")
HEARTBEAT = Path("/tmp/heartbeat")  # liveness probe checks its age

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
log = logging.getLogger("rag-indexer").info

s3 = boto3.client("s3", region_name=REGION)
s3v = boto3.client("s3vectors", region_name=REGION)
sqs = boto3.client("sqs", region_name=REGION)
running = True


# ------------------------------------------------------------------ embedder (vLLM)
def call(path, body):
    req = urllib.request.Request(
        EMBEDDER + path, data=json.dumps(body).encode(), method="POST",
        headers={"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def count_tokens(text):
    return call("/tokenize", {"model": MODEL, "prompt": text, "add_special_tokens": False})["count"]


def embed(texts):
    data = call("/v1/embeddings", {"model": MODEL, "input": texts})["data"]
    return [d["embedding"] for d in sorted(data, key=lambda d: d["index"])]


# ------------------------------------------------------------------ parse + chunk
def parse(text):
    """'# Title' then '## Section' blocks -> (title, [(section, body), ...])."""
    title, sections, name, lines = "", [], None, []
    for line in text.splitlines():
        if line.startswith("## "):
            if name and "".join(lines).strip():
                sections.append((name, " ".join(l.strip() for l in lines if l.strip())))
            name, lines = line[3:].strip(), []
        elif line.startswith("# ") and not title:
            title = line[2:].strip()
        elif name:
            lines.append(line)
    if name and "".join(lines).strip():
        sections.append((name, " ".join(l.strip() for l in lines if l.strip())))
    return title, sections


def split_section(body):
    """Whole section if it fits; otherwise pack whole sentences up to MAX_TOKENS and start
    each next chunk with the previous chunk's last sentences (up to OVERLAP tokens)."""
    total = count_tokens(body)
    if total <= MAX_TOKENS:
        return [(body, total)]
    sentences = [s for s in re.split(r"(?<=[.!?])\s+", body) if s]
    sizes = [count_tokens(s) for s in sentences]
    chunks, start = [], 0
    while start < len(sentences):
        end, used = start, 0
        while end < len(sentences) and (used + sizes[end] <= MAX_TOKENS or end == start):
            used += sizes[end]
            end += 1
        chunks.append((" ".join(sentences[start:end]), used))
        if end == len(sentences):
            break
        back, ov = end, 0                      # overlap: walk back while <= OVERLAP tokens
        while back - 1 > start and ov + sizes[back - 1] <= OVERLAP:
            back -= 1
            ov += sizes[back]
        start = back
    return chunks


# ------------------------------------------------------------------ S3 Vectors
def indexed_sources():
    """source -> {"etag": ..., "keys": [...]} for everything in the index."""
    out, token = {}, None
    while True:
        kw = {"vectorBucketName": VECTOR_BUCKET, "indexName": INDEX, "returnMetadata": True}
        if token:
            kw["nextToken"] = token
        page = s3v.list_vectors(**kw)
        for v in page.get("vectors", []):
            md = v.get("metadata", {})
            entry = out.setdefault(md.get("source", "?"), {"etag": md.get("etag"), "keys": []})
            entry["keys"].append(v["key"])
        token = page.get("nextToken")
        if not token:
            return out


def delete_keys(keys):
    for i in range(0, len(keys), 500):
        s3v.delete_vectors(vectorBucketName=VECTOR_BUCKET, indexName=INDEX, keys=keys[i:i + 500])


def index_file(source, old_keys=()):
    t0 = time.time()
    obj = s3.get_object(Bucket=DOCS_BUCKET, Key=source)
    etag = obj["ETag"].strip('"')
    title, sections = parse(obj["Body"].read().decode("utf-8"))

    records = []                               # chunk + enrichment (metadata)
    for section, body in sections:
        for text, tokens in split_section(body):
            records.append({"source": source, "title": title, "section": section,
                            "chunk": len(records) + 1, "tokens": tokens, "etag": etag, "text": text})
    if not records:
        log(f"skip   {source}: no '## ' sections")
        return

    # Embed "title - section: text" so every chunk carries its context.
    vectors = embed([f"{r['title']} - {r['section']}: {r['text']}" for r in records])
    items = [{"key": f"{source}#{r['chunk']}", "data": {"float32": v},
              "metadata": {k: r[k] for k in ("source", "title", "section", "chunk", "etag", "text")}}
             for r, v in zip(records, vectors)]
    for i in range(0, len(items), 500):
        s3v.put_vectors(vectorBucketName=VECTOR_BUCKET, indexName=INDEX, vectors=items[i:i + 500])
    stale = sorted(set(old_keys) - {it["key"] for it in items})
    if stale:
        delete_keys(stale)

    for r in records:
        log(f"  {source}#{r['chunk']:<3} {r['section']:<16} {r['tokens']:>3} tokens")
    log(f"index  {source}: {len(items)} chunks, {len(vectors[0])} dims, "
        f"{len(stale)} stale removed, {time.time() - t0:.1f}s")


def remove_file(source, keys):
    delete_keys(keys)
    log(f"delete {source}: {len(keys)} vectors removed")


# ------------------------------------------------------------------ sync logic
def bucket_files():
    files = {}
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=DOCS_BUCKET):
        for o in page.get("Contents", []):
            if o["Key"].endswith(SUFFIXES):
                files[o["Key"]] = o["ETag"].strip('"')
    return files


def reconcile():
    files, indexed = bucket_files(), indexed_sources()
    log(f"reconcile: {len(files)} files in s3://{DOCS_BUCKET}, {len(indexed)} sources in index")
    for source, etag in sorted(files.items()):
        old = indexed.get(source)
        if old and old["etag"] == etag:
            log(f"ok     {source}: unchanged, {len(old['keys'])} chunks")
        else:
            index_file(source, old["keys"] if old else ())
    for source in sorted(set(indexed) - set(files)):
        remove_file(source, indexed[source]["keys"])


def sync_one(source):
    """Idempotent: look at the bucket now, whatever the event said."""
    if not source.endswith(SUFFIXES):
        log(f"skip   {source}: not {SUFFIXES}")
        return
    old = indexed_sources().get(source, {"keys": []})
    try:
        s3.head_object(Bucket=DOCS_BUCKET, Key=source)
    except s3.exceptions.ClientError as e:
        if e.response["Error"]["Code"] in ("404", "NoSuchKey"):
            remove_file(source, old["keys"])
            return
        raise
    index_file(source, old["keys"])


def main():
    def stop(*_):
        global running
        running = False
    signal.signal(signal.SIGTERM, stop)

    HEARTBEAT.touch()
    reconcile()
    log(f"waiting for S3 events on {QUEUE_URL.rsplit('/', 1)[-1]}")
    while running:
        HEARTBEAT.touch()
        msgs = sqs.receive_message(QueueUrl=QUEUE_URL, MaxNumberOfMessages=10,
                                   WaitTimeSeconds=20).get("Messages", [])
        for m in msgs:
            event = json.loads(m["Body"])
            source = event.get("detail", {}).get("object", {}).get("key", "")
            log(f"event  {event.get('detail-type')}: {source}")
            try:
                sync_one(source)
            except Exception as e:  # leave the message: SQS retries it, then the DLQ keeps it
                log(f"error  {source}: {e!r}")
                continue
            sqs.delete_message(QueueUrl=QUEUE_URL, ReceiptHandle=m["ReceiptHandle"])
    log("stopped")


if __name__ == "__main__":
    main()
