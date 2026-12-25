#!/usr/bin/env python3
"""Build each guide as ONE self-contained HTML file (CSS, JS, diagrams, icons, screenshots inlined).

    python3 guide-src/build.py            # all guides
    python3 guide-src/build.py rag eks    # some guides

Sources:  guide-src/<guide>/GUIDE.md (+ header.html, template.html, assets/); icons in guide-src/shared/icons
Output:   <project>/guide.html, next to the project files it links to
Requires pandoc + python3.

GUIDE.md is split at top-level "# " headings (outside code fences); each part in PAGES becomes a sidebar
group with its sections nested under it.
"""
import base64
import html
import json
import mimetypes
import pathlib
import re
import subprocess
import sys
import tempfile

SRC_ROOT = pathlib.Path(__file__).resolve().parent            # .../AI_Infra_GPU/guide-src
ROOT = SRC_ROOT.parent
REPO = "https://github.com/patel0ankur/ai-infra-gpu/blob/main/"   # project-file links open on GitHub
ICONS = SRC_ROOT / "shared" / "icons"

# Each part: file key, nav title, subtitle, regex for the "# " headings it owns, nav group, summary, mini-map parts
EKS_PAGES = [
    ("index.html",          "Overview",            "Goal · prerequisites · architecture", r"^Architecture$",
     "Start here", "What you will build, what it costs, and how the pieces fit together.", []),
    ("01-concepts.html",    "Concepts",            "GPUs · vLLM · how requests arrive", r"^(What It Takes to Serve a Model on EKS|Why AI Inference Is Different|How Requests Reach the Model)$",
     "Start here", "What it takes to run a model on EKS GPUs, why inference is harder than a normal API, and how requests reach the model.", ["cluster", "app", "vllm"]),
    ("02-cluster.html",     "GPU Cluster",         "Steps 1–2",                      r"^[12]\. ",
     "Build it", "Set your variables, create the VPC, EKS cluster and GPU nodes with CloudFormation, and prove Kubernetes can see the GPU.", ["cluster"]),
    ("03-llm-and-app.html", "LLM & AI App",        "Steps 3–4",                      r"^[34]\. ",
     "Build it", "Run the model with vLLM on the GPU, put a small FastAPI app in front of it, and test both from inside the cluster.", ["app", "vllm"]),
    ("04-gateway.html",     "Gateway API & Envoy", "Steps 5–11",                     r"^(5|6|7|8|9|10|11)\. ",
     "Build it", "Install the controllers, create a public gateway behind an NLB and an internal one for the LLM, then add routes and traffic policies.", ["client", "nlb", "pubgw", "llmgw", "vllm"]),
    ("05-rate-limits-and-load.html", "Rate Limits & Load", "Steps 12–13",              r"^(12|13)\. ",
     "Build it", "Rate limiting and backpressure, then load tests that show where the system says no.", ["pubgw", "app", "vllm"]),
    ("06-monitoring.html",  "GPU Monitoring",      "Steps 14–25",                    r"^((1[4-9]|2[0-9])\. |Key Takeaway$)",
     "Build it", "Collect GPU telemetry with DCGM Exporter, store and query it in Prometheus, alert on it, and graph the GPUs, the vLLM workload and the Envoy gateways in Grafana.", ["pubgw", "llmgw", "vllm", "cluster"]),
    ("07-operations.html",  "Operations",          "Next steps · clean up · troubleshooting", r"^(Next Steps|Clean Up|Troubleshooting)$",
     "After the build", "What to add next, how to tear everything down without orphaned costs, and fixes for common problems.", []),
    ("08-reference.html",   "Reference",           "Why · glossary",    r"^(Why This Architecture|Glossary)$",
     "After the build", "Why each layer exists, what to add before production, and a glossary of every term.", []),
]

RAG_PAGES = [
    ("index.html",          "Overview",            "Goal · what you'll build · architecture", r"^Architecture$",
     "Start here", "What a RAG pipeline is, what you will build on EKS, and how the pieces fit together.", []),
    ("01-concepts.html",    "RAG Concepts",        "Chunks · embeddings · vectors · reranking", r"^(What RAG Is|RAG as a Library|Chunking|Ingestion and Enrichment|Embeddings|Vector Index|Query Embedding and Semantic Retrieval|Reranking|Relevant Context and Grounding|Citations|The Whole Pipeline|Sharing a GPU: Time-Slicing, MPS and MIG)$",
     "Start here", "Every RAG term in plain language, with small examples, before any code.", ["api", "embed", "vdb", "rerank", "llm"]),
    ("02-gpu-sharing.html", "GPU Sharing",         "Step 1",                         r"^1\. ",
     "Build it", "Advertise each A10G as three GPUs with time-slicing and shrink Qwen's memory, so the embedder and reranker fit next to it.", ["llm", "embed", "rerank"]),
    ("03-embedder.html",    "Embedding Model",     "Step 2",                         r"^2\. ",
     "Build it", "Serve bge-small-en-v1.5 on vLLM in the second GPU slice and see real 384-number embeddings and similarity scores.", ["embed"]),
    ("04-reranker.html",    "Reranker",            "Step 3",                         r"^3\. ",
     "Build it", "Serve bge-reranker-base in the third GPU slice and see it fix the order the embedder got wrong.", ["rerank"]),
    ("05-storage.html",     "Storage & IAM",       "Step 4",                         r"^4\. ",
     "Build it", "Create the documents bucket, the S3 Vectors index and least-privilege IAM roles with Pod Identity, all in CloudFormation.", ["vdb"]),
    ("06-documents.html",   "Documents",           "Step 5",                         r"^5\. ",
     "Build it", "Write the sample documents, measure their sections in tokens, choose the chunk rule, and upload them to S3.", []),
    ("07-indexing.html",    "Automatic Indexing",  "Step 6",                         r"^6\. ",
     "Build it", "S3 events flow through EventBridge and SQS to an always-on rag-indexer that chunks, enriches, embeds and stores every new file within seconds.", ["vdb", "embed"]),
    ("08-rag-api.html",     "RAG API",             "Step 7",                         r"^7\. ",
     "Build it", "rag-api answers from the documents: embed, search S3 Vectors, rerank, and Qwen2.5-3B writes a quoted, cited answer, or says I don't know.", ["api", "embed", "vdb", "rerank", "llm"]),
    ("09-improvements.html", "Production Improvements", "Step 8",                  r"^8\. ",
     "Build it", "Query rewriting for multi-hop questions, hybrid search (vectors + BM25 with RRF), and caching, with before/after results.", ["api", "vdb", "rerank", "llm"]),
    ("10-takeaways.html",   "Key Takeaways",       "Summary",                        r"^(Key Takeaways)$",
     "Reference", "RAG in one sentence, why every stage matters, and what makes a prototype production-grade.", ["api", "embed", "vdb", "rerank", "llm"]),
    ("11-reference.html",   "Reference",           "Glossary",                       r"^(Glossary)$",
     "Reference", "Every term in the guide, in plain language.", []),
]

DLAMI_PAGES = [
    ("index.html",              "Overview",          "Goal · prerequisites · layers", r"^Environment Layers$",
     "Start here", "What the AMI already gives you, what you add, and how the layers fit together.", []),
    ("01-system.html",          "System Setup",      "Steps 1–4",                     r"^[1-4]\. ",
     "Build it", "Connect, inspect the instance, update packages safely, add tools and keep the network closed.", []),
    ("02-python-ai.html",       "Python & AI Stack", "Steps 5–8",                     r"^[5-8]\. ",
     "Build it", "Create a virtual environment, install the AI libraries, check the NVIDIA driver and CUDA, and install PyTorch.", []),
    ("03-gpu-containers.html",  "GPU & Containers",  "Steps 9–11",                    r"^(9|10|11)\. ",
     "Build it", "Benchmark the GPU, set up Docker, and run containers that can use the GPU.", []),
    ("04-troubleshooting.html", "Troubleshooting",   "Fixes for common problems",     r"^Troubleshooting$",
     "After the build", "Fixes for the problems you are most likely to hit.", []),
]

GUIDES = {
    "eks": dict(
        src="eks", out={"eks-gpu-llm-inference/guide.html": {"eks-gpu-llm-inference/": REPO + "eks-gpu-llm-inference/"}},
        title="Serve an LLM on EKS GPUs behind Envoy Gateway", brand="EKS GPU LLM Guide", pages=EKS_PAGES,
        js_replace={'var GLOSS_PAGE = "08-reference.html"': 'var GLOSS_PAGE = ""'}, meta={}),
    "rag": dict(
        src="rag", out={"eks-rag-pipeline/guide.html": {"eks-rag-pipeline/": REPO + "eks-rag-pipeline/"}},
        title="Build a RAG Pipeline on EKS GPUs", brand="EKS RAG Pipeline Guide", pages=RAG_PAGES,
        js_replace={},
        meta={"brand": "EKS RAG Pipeline Guide", "topicLabel": "Concept",
              "mapNodes": [["client", "Client", "you", "user.svg", "inv"], ["api", "rag-api", "FastAPI", "k8s-pod.svg", ""],
                           ["embed", "Embedder", "on GPU", "ui-gpu.svg", "inv"], ["vdb", "S3 Vectors", "vector DB", "ui-layers.svg", "inv"],
                           ["rerank", "Reranker", "on GPU", "ui-gpu.svg", "inv"], ["llm", "vLLM", "Qwen on GPU", "vllm.png", ""]],
              "mapBase": "Foundation: the EKS GPU cluster from the EKS GPU LLM guide (2 × A10G)"}),
    # DLAMI guide reuses the EKS guide's design (header, template, css, js)
    "dlami": dict(
        src="dlami", design="eks",
        out={"dlami-gpu-dev-environment/guide.html": {"ai-lab-gpu-instance.yaml": REPO + "dlami-gpu-dev-environment/ai-lab-gpu-instance.yaml"}},
        title="AI Development Environment on a GPU Instance", brand="EC2 GPU Dev Guide", pages=DLAMI_PAGES,
        js_replace={'var GLOSS_PAGE = "08-reference.html"': 'var GLOSS_PAGE = ""'},
        meta={"standalone": True, "brand": "EC2 GPU Dev Guide", "brandIcon": "dlami.svg"}),
}


def split_sections(text):
    """Return (preamble, [(title, block_text), ...]) split on '# ' outside fences."""
    pre, sections, cur_title, buf, fence = [], [], None, [], False
    for line in text.splitlines(keepends=True):
        if line.lstrip().startswith("```"):
            fence = not fence
        if not fence and line.startswith("# "):
            if cur_title is None:
                pre = buf
            else:
                sections.append((cur_title, "".join(buf)))
            cur_title, buf = line[2:].strip(), [line]
            continue
        buf.append(line)
    if cur_title is None:
        pre = buf
    else:
        sections.append((cur_title, "".join(buf)))
    return "".join(pre), sections


def data_uri(path):
    mime = "image/svg+xml" if path.suffix == ".svg" else (mimetypes.guess_type(str(path))[0] or "application/octet-stream")
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode()


def section_id(doc, title):
    m = re.search(r'<h1 id="([^"]+)"[^>]*>' + re.escape(html.escape(title, quote=False)), doc)
    return m.group(1) if m else None


def build(name, cfg):
    src = SRC_ROOT / cfg["src"]
    design = SRC_ROOT / cfg.get("design", cfg["src"])
    assets_dir = design / "assets"
    pages = cfg["pages"]

    preamble, sections = split_sections((src / "GUIDE.md").read_text())
    assigned = {p[0]: [] for p in pages}
    for title, block in sections:
        for f, _, _, pat, *_ in pages:
            if re.search(pat, title):
                assigned[f].append((title, block))
                break
        else:
            raise SystemExit(f"{name}: no part for section {title!r}")
    md = preamble + "\n".join(b for f, *_ in pages for _, b in assigned[f])

    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp)
        (tmp / "g.md").write_text(md)
        (tmp / "before.html").write_text("<!--NAV-->\n")
        subprocess.run(["pandoc", str(tmp / "g.md"), "-f", "gfm", "-t", "html5", "-s", "--wrap=none",
                        "--highlight-style=breezedark", "--template", str(design / "template.html"),
                        "-H", str(design / "header.html"), "-B", str(tmp / "before.html"),
                        "--metadata", f"title={cfg['title']}", "-o", str(tmp / "out.html")], check=True)
        doc = (tmp / "out.html").read_text()

    # sidebar: each part, with its sections nested under it
    first_id, groups, order, pages_meta = {}, {}, [], []
    for i, (f, title, sub, _, group, summary, mp) in enumerate(pages):
        secs = [(t, section_id(doc, t)) for t, _ in assigned[f]]
        first_id[f] = secs[0][1] if secs else "main"
        items = []
        for t, sid in secs:
            m = re.match(r"^(\d+)\.\s+(.*)$", t)
            n = f'<span class="n">{m.group(1)}</span>{html.escape(m.group(2))}' if m else \
                f'<span class="n">·</span>{html.escape(t)}'
            items.append(f'<li><a href="#{sid}">{n}</a></li>')
        if group not in groups:
            groups[group] = []
            order.append(group)
        groups[group].append(
            f'<li class="page"><a class="page-link" href="#{first_id[f]}"><span class="n">{i:02d}</span>'
            f'<span class="pt">{html.escape(title)}<small>{html.escape(sub)}</small></span></a>'
            f'<ul class="sections">{"".join(items)}</ul></li>')
        pages_meta.append({"file": "#" + first_id[f], "title": title, "sub": sub, "group": group,
                           "summary": summary, "map": mp})
    section_part = {sid: title for f, title, *_ in pages for t, _ in assigned[f] if (sid := section_id(doc, t))}
    meta = {"current": 0, "home": "#main", "pages": pages_meta, "glossPage": pages_meta[0]["file"],
            "sectionPart": section_part, **cfg["meta"]}
    nav = ('<nav id="sitenav" aria-label="Guide">' +
           "".join(f'<div class="toc-label">{html.escape(g)}</div><ul class="pages">{"".join(groups[g])}</ul>' for g in order) +
           "</nav>\n" + '<script id="guide-meta" type="application/json">' + json.dumps(meta) + "</script>\n")
    doc = doc.replace("<!--NAV-->", nav, 1)

    # links: other parts -> their first section; project files -> their location
    for f in first_id:
        doc = doc.replace(f'href="{f}"', f'href="#{first_id[f]}"')
        doc = re.sub(rf'href="{re.escape(f)}#([^"]+)"', r'href="#\1"', doc)

    # inline diagrams
    def svg(fname):
        return (assets_dir / fname).read_text().replace('href="icons/', 'href="assets/icons/')
    if (assets_dir / "architecture.svg").exists():
        doc = doc.replace('<div class="arch-embed"></div>', '<div class="arch-scroll">' + svg("architecture.svg") + "</div>")
    doc = re.sub(r'<div class="svg-embed" data-src="([^"]+)"></div>',
                 lambda m: '<div class="arch-scroll">' + svg(m.group(1)) + "</div>", doc)

    # inline CSS and JS
    css = (assets_dir / "guide.css").read_text()
    js = (assets_dir / "guide.js").read_text()
    for a, b in cfg["js_replace"].items():
        js = js.replace(a, b)
    doc = doc.replace('<link rel="stylesheet" href="assets/guide.css">', "<style>\n" + css + "\n</style>")
    doc = doc.replace('<script src="assets/guide.js" defer></script>', "")

    # every image / figure as a data URI, referenced by its old assets/ path
    assets = {}
    for p in sorted(ICONS.rglob("*")):
        if p.is_file():
            assets["assets/icons/" + p.relative_to(ICONS).as_posix()] = data_uri(p)
    for p in sorted(assets_dir.rglob("*")):
        if p.is_file() and p.suffix in (".svg", ".png", ".html"):
            assets["assets/" + p.relative_to(assets_dir).as_posix()] = data_uri(p)
    doc = re.sub(r'(src|href|data-dark|data-light)="(assets/[^"]+)"',
                 lambda m: f'{m.group(1)}="{assets.get(m.group(2), m.group(2))}"', doc)
    # references guide.js creates at runtime: only ship what the page can ask for
    dyn = {k: v for k, v in assets.items() if k.startswith("assets/icons/") or k == "assets/architecture.svg"}
    fixer = ("<script>(function(){var A=" + json.dumps(dyn) + ";function fix(r){(r||document).querySelectorAll("
             "'img[src^=\"assets/\"],image[href^=\"assets/\"],a[href^=\"assets/\"],link[href^=\"assets/\"]').forEach(function(e){"
             "['src','href'].forEach(function(k){var v=e.getAttribute(k);if(v&&A[v])e.setAttribute(k,A[v]);});});}"
             "document.addEventListener('DOMContentLoaded',function(){fix();new MutationObserver(function(ms){ms.forEach(function(m){"
             "m.addedNodes.forEach(function(n){if(n.nodeType===1){fix(n.parentNode||n);}});});}).observe(document.body,{childList:true,subtree:true});});})();</script>")
    left = sorted(set(re.findall(r'(?:src|href|data-dark|data-light)="(assets/[^"]+)"', doc)))
    crumb = ("<script>(function(){var SP=" + json.dumps(section_part) + ";document.addEventListener('DOMContentLoaded',function(){"
             "var b=document.querySelector('#topbar .crumb b');if(!b)return;var hs=[].slice.call(document.querySelectorAll('section.doc h1[id]'))"
             ".filter(function(h){return SP[h.id];});function upd(){var cur=hs[0];hs.forEach(function(h){if(h.getBoundingClientRect().top<140)cur=h;});"
             "if(cur&&b.textContent!==SP[cur.id])b.textContent=SP[cur.id];}upd();addEventListener('scroll',upd,{passive:true});});})();</script>")
    doc = doc.replace("</body>", "<script>\n" + js + "\n</script>\n" + fixer + "\n" + crumb + "\n</body>", 1)
    for out, links in cfg["out"].items():
        page = doc
        for old, new in links.items():          # project-file links: relative to the guide, or to GitHub
            page = page.replace(f'href="{old}"', f'href="{new or "./"}"').replace(f'href="{old}', f'href="{new}')
        path = ROOT / out
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(page)
        print(f"wrote {out}  {path.stat().st_size/1e6:.1f} MB  unresolved static assets: {left or 'none'}")


def main():
    names = sys.argv[1:] or list(GUIDES)
    for n in names:
        if n not in GUIDES:
            raise SystemExit(f"unknown guide {n!r}; choose from {', '.join(GUIDES)}")
        build(n, GUIDES[n])


if __name__ == "__main__":
    main()
