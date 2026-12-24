"""Kubernetes file-relation diagrams for the RAG guide.

Cards coloured by kind (a type chip, a name, a detail line), smooth arrows coloured by what the link
means: creates (grey), runtime call or data (orange), credentials or keys (pink, dashed), selects or
schedules (blue, dashed). Follows the guide's light/dark theme.
Run:  python3 build.py   ->  ../../assets/k8s-*.svg
"""
import math
from html import escape
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "assets"
KINDS = ["file", "work", "pod", "svc", "cfg", "aws", "gpu", "node"]
EDGES = ["make", "flow", "auth", "sel"]

CSS = """
.kr{--kr-bg:var(--surface,#F8FAFC);--kr-fg:var(--fg,#0F172A);--kr-muted:var(--muted,#64748B);--kr-line:color-mix(in srgb,var(--kr-fg) 12%,transparent);
--kr-file:#2F8A4C;--kr-work:#C25E0C;--kr-pod:#9A7B0A;--kr-svc:#2672B5;--kr-cfg:#B03F78;--kr-aws:#6E4CC2;--kr-gpu:#C23B2B;--kr-node:#5F6672;
--kr-make:#8A93A3;--kr-flow:#E07A1F;--kr-auth:#C2508A;--kr-sel:#3B87C8}
:root[data-theme="dark"] .kr{--kr-file:#7BCB8F;--kr-work:#F29A4A;--kr-pod:#E8CF62;--kr-svc:#73B5EE;--kr-cfg:#EE9AC6;--kr-aws:#B49BF5;--kr-gpu:#F27D6A;--kr-node:#A8AFBB;
--kr-make:#7C8494;--kr-flow:#F29A4A;--kr-auth:#EE9AC6;--kr-sel:#73B5EE}
.kr .bg{fill:var(--kr-bg)}
.kr .dot{fill:var(--kr-line)}
.kr text{fill:var(--kr-fg);font-family:IBM Plex Sans,system-ui,-apple-system,Segoe UI,sans-serif}
.kr .nm{font-family:JetBrains Mono,ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;font-weight:600}
.kr .dt{font-size:11.5px;fill:var(--kr-muted)}
.kr .chip{font-size:9.5px;font-weight:700;letter-spacing:.07em;text-transform:uppercase}
.kr .gh{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.kr .gn{font-size:11px;fill:var(--kr-muted)}
.kr .lb{font-size:11px;font-weight:600}
.kr .pill{fill:var(--kr-bg)}
.kr .num{font-size:11px;font-weight:700;fill:var(--kr-bg)}
.kr .lg{font-size:11px;fill:var(--kr-muted)}
.kr .shadow{fill:color-mix(in srgb,var(--kr-fg) 7%,transparent)}
""" + "".join(
    f".kr .k-{k} .card{{fill:color-mix(in srgb,var(--kr-{k}) 7%,var(--kr-bg));stroke:color-mix(in srgb,var(--kr-{k}) 55%,var(--kr-bg));stroke-width:1.2}}"
    f".kr .k-{k} .bar{{fill:var(--kr-{k})}}"
    f".kr .k-{k} .chip{{fill:var(--kr-{k})}}"
    f".kr .k-{k} .chipbg{{fill:color-mix(in srgb,var(--kr-{k}) 14%,var(--kr-bg))}}"
    f".kr .g-{k} .gbox{{fill:color-mix(in srgb,var(--kr-{k}) 4%,transparent);stroke:color-mix(in srgb,var(--kr-{k}) 45%,var(--kr-bg));stroke-width:1.2;stroke-dasharray:5 4}}"
    f".kr .g-{k} .gh{{fill:var(--kr-{k})}}"
    for k in KINDS
) + "".join(
    f".kr .e-{e}{{fill:none;stroke:var(--kr-{e});stroke-width:1.7}}.kr .h-{e}{{fill:var(--kr-{e})}}.kr .t-{e}{{fill:var(--kr-{e})}}"
    f".kr .n-{e}{{fill:var(--kr-{e})}}"
    for e in EDGES
) + ".kr .e-auth,.kr .e-sel{stroke-dasharray:5 4}"


def mono_w(s, size=13):
    return len(s) * size * 0.6


def sans_w(s, size=11.5):
    return len(s) * size * 0.54


class Fig:
    def __init__(self, name, w, h, title, desc):
        self.name, self.w, self.h, self.title, self.desc = name, w, h, title, desc
        self.groups, self.edges, self.nodes, self.extra, self.labels = [], [], [], [], []
        self.box = {}

    # ---------------------------------------------------------------- shapes
    def node(self, key, x, y, w, kind, chip, name, *details, h=None):
        h = h or (44 + 15 * len(details) + (6 if details else 0))
        self.box[key] = (x, y, w, h)
        assert mono_w(name) <= w - 28, f"{self.name}:{key} name too long ({mono_w(name):.0f} > {w - 28})"
        for d in details:
            assert sans_w(d) <= w - 26, f"{self.name}:{key} detail too long: {d}"
        cw = len(chip) * 6.6 + 14
        s = [f'<g class="k-{kind}">',
             f'<rect class="shadow" x="{x + 1}" y="{y + 3}" width="{w}" height="{h}" rx="10"/>',
             f'<rect class="card" x="{x}" y="{y}" width="{w}" height="{h}" rx="10"/>',
             f'<rect class="bar" x="{x}" y="{y + 10}" width="3.5" height="{h - 20}" rx="1.75"/>',
             f'<rect class="chipbg" x="{x + 14}" y="{y + 10}" width="{cw:.0f}" height="16" rx="8"/>',
             f'<text class="chip" x="{x + 21}" y="{y + 21.5}">{escape(chip)}</text>',
             f'<text class="nm" x="{x + 14}" y="{y + 43}">{escape(name)}</text>']
        for i, d in enumerate(details):
            s.append(f'<text class="dt" x="{x + 14}" y="{y + 61 + i * 15}">{escape(d)}</text>')
        s.append("</g>")
        self.nodes.append("".join(s))

    def group(self, x, y, w, h, kind, head, note=None, bottom=False):
        s = f'<g class="g-{kind}"><rect class="gbox" x="{x}" y="{y}" width="{w}" height="{h}" rx="14"/>'
        s += f'<text class="gh" x="{x + 16}" y="{y + h - 12 if bottom else y + 22}">{escape(head)}</text>'
        if note:
            s += f'<text class="gn" x="{x + w - 16}" y="{y + 22}" text-anchor="end">{escape(note)}</text>'
        self.groups.append(s + "</g>")

    def side(self, key, s, t=0.5):
        if key == "@":
            return (s, t), "b"
        x, y, w, h = self.box[key]
        return {"l": (x, y + h * t), "r": (x + w, y + h * t), "t": (x + w * t, y), "b": (x + w * t, y + h)}[s], s

    # ---------------------------------------------------------------- arrows
    def edge(self, a, b, kind="flow", label=None, num=None, at=0.5, dx=0, dy=-1, both=False, via=None):
        """a, b = (key, side[, t]); via = list of points for an orthogonal-ish path with rounded corners."""
        (p0, s0), (p3, s3) = self.side(*a), self.side(*b)
        if via:
            pts = [p0, *via, p3]
            d = rounded(pts, 14)
            mid = midpoint(pts, at)
            tail, tip = pts[-2], p3
            start_dir = pts[1]
        else:
            k = max(28, 0.45 * math.dist(p0, p3))
            c1 = push(p0, s0, k)
            c2 = push(p3, s3, k)
            d = f"M{p0[0]:.1f} {p0[1]:.1f} C{c1[0]:.1f} {c1[1]:.1f} {c2[0]:.1f} {c2[1]:.1f} {p3[0]:.1f} {p3[1]:.1f}"
            mid = bez(p0, c1, c2, p3, at)
            tail, tip = c2, p3
            start_dir = c1
        s = f'<path class="e-{kind}" d="{d}"/>' + head(tail, tip, kind)
        if both:
            s += head(start_dir, p0, kind)
        mx, my = mid[0] + dx, mid[1] + dy
        self.edges.append(s)
        s = ""
        if label is not None:
            tw = sans_w(label, 11) + (0 if label else -10) + 14 + (20 if num else 0)
            s += f'<rect class="pill" x="{mx - tw / 2:.1f}" y="{my - 10:.1f}" width="{tw:.1f}" height="19" rx="9.5"/>'
            tx = mx - tw / 2 + 7
            if num:
                s += f'<circle class="n-{kind}" cx="{tx + 7:.1f}" cy="{my - 0.5:.1f}" r="7.5"/><text class="num" x="{tx + 7:.1f}" y="{my + 3.5:.1f}" text-anchor="middle">{num}</text>'
                tx += 20
            s += f'<text class="lb t-{kind}" x="{tx:.1f}" y="{my + 3.8:.1f}">{escape(label)}</text>'
        self.labels.append(s)

    def legend(self, edges=("make", "flow", "auth", "sel")):
        names = {"make": "creates", "flow": "calls / data", "auth": "credentials / key", "sel": "selects / schedules"}
        x, y = 24, self.h - 22
        s = []
        for e in edges:
            s.append(f'<path class="e-{e}" d="M{x} {y} L{x + 26} {y}"/>' + head((x, y), (x + 32, y), e))
            s.append(f'<text class="lg" x="{x + 40}" y="{y + 4}">{names[e]}</text>')
            x += 60 + sans_w(names[e], 11) + 18
        self.extra.append("".join(s))

    def save(self):
        dots = "".join(f'<circle class="dot" cx="{x}" cy="{y}" r="0.9"/>' for x in range(18, self.w, 22) for y in range(18, self.h, 22))
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" class="kr" role="img" aria-labelledby="{self.name}-t {self.name}-d">'
               f'<title id="{self.name}-t">{escape(self.title)}</title><desc id="{self.name}-d">{escape(self.desc)}</desc><style>{CSS}</style>'
               f'<rect class="bg" width="{self.w}" height="{self.h}" rx="14"/>{dots}'
               + "".join(self.groups) + "".join(self.edges) + "".join(self.nodes) + "".join(self.labels) + "".join(self.extra) + "</svg>\n")
        (OUT / f"{self.name}.svg").write_text(svg)
        print("wrote", f"{self.name}.svg")


def push(p, s, k):
    return {"l": (p[0] - k, p[1]), "r": (p[0] + k, p[1]), "t": (p[0], p[1] - k), "b": (p[0], p[1] + k)}[s]


def bez(p0, p1, p2, p3, t):
    u = 1 - t
    return tuple(u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * d for a, b, c, d in zip(p0, p1, p2, p3))


def rounded(pts, r):
    d = f"M{pts[0][0]:.1f} {pts[0][1]:.1f}"
    for i in range(1, len(pts) - 1):
        (x0, y0), (x1, y1), (x2, y2) = pts[i - 1], pts[i], pts[i + 1]
        l1, l2 = math.dist((x0, y0), (x1, y1)), math.dist((x1, y1), (x2, y2))
        rr = min(r, l1 / 2, l2 / 2)
        a = (x1 - (x1 - x0) / l1 * rr, y1 - (y1 - y0) / l1 * rr)
        b = (x1 + (x2 - x1) / l2 * rr, y1 + (y2 - y1) / l2 * rr)
        d += f" L{a[0]:.1f} {a[1]:.1f} Q{x1:.1f} {y1:.1f} {b[0]:.1f} {b[1]:.1f}"
    return d + f" L{pts[-1][0]:.1f} {pts[-1][1]:.1f}"


def midpoint(pts, t):
    lens = [math.dist(a, b) for a, b in zip(pts, pts[1:])]
    goal = sum(lens) * t
    for (a, b), l in zip(zip(pts, pts[1:]), lens):
        if goal <= l:
            f = goal / l
            return (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)
        goal -= l
    return pts[-1]


def head(a, b, kind):
    ang = math.atan2(b[1] - a[1], b[0] - a[0])
    l, w = 9, 4.6
    p1 = (b[0] - l * math.cos(ang) + w * math.sin(ang), b[1] - l * math.sin(ang) - w * math.cos(ang))
    p2 = (b[0] - l * math.cos(ang) - w * math.sin(ang), b[1] - l * math.sin(ang) + w * math.cos(ang))
    return f'<path class="h-{kind}" d="M{b[0]:.1f} {b[1]:.1f} L{p1[0]:.1f} {p1[1]:.1f} L{p2[0]:.1f} {p2[1]:.1f}Z"/>'


# =================================================================== Step 1: time-slicing
f = Fig("k8s-time-slicing", 960, 580, "How time-slicing turns one GPU into three",
        "nvdp-time-slicing-values.yaml is installed with Helm, which stores the config in a ConfigMap. The device plugin Pod "
        "(a DaemonSet, one Pod per GPU node) copies it with its init container, the device plugin reads replicas: 3 and a "
        "sidecar watches for changes. The plugin advertises GPU 0 as three slices, so the kubelet reports nvidia.com/gpu: 3, "
        "and three Pods each request one slice: llm, embedder and reranker.")
f.node("vals", 24, 30, 290, "file", "Helm values", "nvdp-time-slicing-values.yaml", "k8s/gpu-sharing/ · replicas: 3")
f.node("cm", 430, 30, 300, "cfg", "ConfigMap", "nvdp-…-configs", "ns nvidia-device-plugin")
f.edge(("vals", "r"), ("cm", "l"), "make", "helm install", dy=-16)
f.group(24, 140, 912, 136, "work", "Device plugin Pod", "DaemonSet · one Pod per GPU node")
f.node("init", 44, 176, 270, "pod", "init container", "config-manager", "copies the config to /config")
f.node("main", 345, 176, 270, "pod", "main container", "nvidia-device-plugin", "reads /config: replicas: 3")
f.node("side", 646, 176, 270, "pod", "sidecar", "config-manager", "watches the ConfigMap")
f.edge(("cm", "b", 0.12), ("init", "t", 0.5), "make", "mounted as a volume", via=[(466, 120), (179, 120)], at=0.45)
f.edge(("init", "r"), ("main", "l"), "make")
f.edge(("side", "l"), ("main", "r"), "sel")
f.group(24, 304, 912, 108, "gpu", "GPU node", "g5.xlarge")
f.node("gpu", 44, 336, 200, "gpu", "physical GPU", "GPU 0 · A10G", "23,028 MiB")
for i in range(3):
    f.node(f"s{i}", 300 + i * 120, 340, 104, "pod", "slice", f"gpu:{i}", h=56)
f.node("kube", 690, 336, 226, "node", "kubelet", "nvidia.com/gpu: 3", "what the node advertises")
f.edge(("gpu", "r"), ("s0", "l"), "make", "×3")
f.edge(("main", "b", 0.47), ("s1", "t"), "make", "advertises 3 slices")
f.edge(("s2", "r"), ("kube", "l"), "make")
for i, (k, name, d1, d2) in enumerate([("llm", "llm (ns ai)", "Qwen2.5-3B · 60% memory", "llm-shared-gpu-patch.yaml"),
                                       ("emb", "embedder (ns rag)", "bge-small · 15% memory", "01-embedder.yaml"),
                                       ("rr", "reranker (ns rag)", "bge-reranker · 15% memory", "02-reranker.yaml")]):
    f.node(k, 24 + i * 310, 446, 292, "pod", "Pod · nvidia.com/gpu: 1", name, d1, d2)
    sx = 352 + i * 120
    f.edge((f"s{i}", "b"), (k, "t"), "sel", via=[(sx, 424), (170 + i * 310, 424)])
f.legend(("make", "sel"))
f.save()

# =================================================================== Step 3: the model files
f = Fig("k8s-models", 960, 520, "How the model files fit together",
        "00-namespace.yaml creates namespace rag. 01-embedder.yaml and 02-reranker.yaml each create a Deployment (2 replicas, "
        "one per GPU node) and a Service on port 8000 that finds the Pods by label. The Secret rag-models-key, created with "
        "kubectl, gives every model Pod its VLLM_API_KEY; rag-indexer and rag-api call the Services with the same key.")
f.node("ns", 24, 30, 240, "file", "YAML", "00-namespace.yaml", "namespace rag")
f.node("ef", 24, 150, 240, "file", "YAML", "01-embedder.yaml", "Deployment + Service")
f.node("rf", 24, 300, 240, "file", "YAML", "02-reranker.yaml", "Deployment + Service")
f.group(300, 18, 636, 444, "node", "namespace rag")
f.edge(("ns", "r"), (300, 52) and ("ns", "r", 0.5), "make") if False else None
f.node("sec", 330, 50, 250, "cfg", "Secret", "rag-models-key", "kubectl create secret")
f.node("ed", 330, 150, 250, "work", "Deployment", "embedder", "replicas: 2 · maxSurge: 0")
f.node("es", 330, 232, 250, "svc", "Service", "embedder:8000", "selector app=embedder")
f.node("rd", 330, 300, 250, "work", "Deployment", "reranker", "replicas: 2 · maxSurge: 0")
f.node("rs", 330, 382, 250, "svc", "Service", "reranker:8000", "selector app=reranker")
f.edge(("ef", "r", 0.4), ("ed", "l"), "make", "creates")
f.edge(("ef", "r", 0.7), ("es", "l"), "make")
f.edge(("rf", "r", 0.4), ("rd", "l"), "make", "creates")
f.edge(("rf", "r", 0.7), ("rs", "l"), "make")
f.edge(("ns", "r"), ("sec", "l"), "make")
f.group(640, 136, 276, 312, "gpu", "GPU nodes", "1 slice each")
for i, (k, d) in enumerate([("ep1", "embedder"), ("ep2", "embedder"), ("rp1", "reranker"), ("rp2", "reranker")]):
    y = 170 + i * 68 + (10 if i > 1 else 0)
    f.node(k, 660, y, 236, "pod", f"Pod · GPU node {i % 2 + 1}", d, h=56)
f.edge(("ed", "r", 0.35), ("ep1", "l"), "make")
f.edge(("ed", "r", 0.65), ("ep2", "l"), "make")
f.edge(("rd", "r", 0.35), ("rp1", "l"), "make")
f.edge(("rd", "r", 0.65), ("rp2", "l"), "make")
f.edge(("es", "r"), ("ep2", "l", 0.7), "sel")
f.edge(("rs", "r"), ("rp2", "l", 0.7), "sel")
f.edge(("sec", "r"), ("ep1", "t", 0.5), "auth", "VLLM_API_KEY", at=0.4, via=[(778, 85)])
f.node("users", 24, 400, 240, "node", "callers", "rag-indexer · rag-api", "same key, http://*.rag")
f.edge(("users", "r"), ("rs", "l", 0.75), "flow", "calls")
f.legend(("make", "flow", "auth", "sel"))
f.save()

# =================================================================== Step 4: the CloudFormation stack
f = Fig("k8s-storage", 960, 520, "What rag-storage.yaml creates",
        "cfn/rag-storage.yaml is deployed as the CloudFormation stack ai-inference-gpu-rag-storage. It creates the documents "
        "bucket (with EventBridge on), the vector bucket rag-vectors and its index docs, the EventBridge rule that puts "
        "file events on SQS rag-ingest (dead-letter queue after 3 tries), the ECR repositories, and two IAM roles that EKS "
        "Pod Identity links to the ServiceAccounts rag-indexer and rag-api.")
f.node("file", 24, 30, 230, "file", "CloudFormation", "rag-storage.yaml", "cfn/ · change set first")
f.node("stack", 24, 150, 230, "work", "CloudFormation stack", "rag-storage", "ai-inference-gpu-rag-storage", "tag auto-delete=never")
f.edge(("file", "b"), ("stack", "t"), "make", "deploy")
f.group(290, 18, 646, 132, "aws", "documents and events")
f.node("bkt", 310, 52, 180, "aws", "S3", "documents", "EventBridge on")
f.node("rule", 520, 52, 180, "aws", "EventBridge rule", "rag-docs-changed", "created / deleted")
f.node("q", 730, 52, 186, "aws", "SQS", "rag-ingest", "DLQ after 3 tries")
f.edge(("bkt", "r"), ("rule", "l"), "flow")
f.edge(("rule", "r"), ("q", "l"), "flow")
f.group(290, 166, 646, 112, "aws", "vectors and images")
f.node("vb", 310, 198, 180, "aws", "S3 Vectors", "rag-vectors", "vector bucket")
f.node("vi", 520, 198, 180, "aws", "index", "docs", "384 dims · cosine")
f.node("ecr", 730, 198, 186, "aws", "ECR", "2 image repos", "rag-indexer · rag-api")
f.edge(("vb", "r"), ("vi", "l"), "make")
f.group(290, 294, 646, 180, "cfg", "access · EKS Pod Identity")
for i, (role, perm, sa) in enumerate([("IndexerRole", "S3 read · SQS · PutVectors", "rag-indexer"),
                                      ("ApiRole", "QueryVectors · Get/List", "rag-api")]):
    y = 326 + i * 74
    f.node(f"r{i}", 310, y, 200, "aws", "IAM role", role, perm)
    f.node(f"p{i}", 540, y, 160, "aws", "Pod Identity", "association", "role → SA", )
    f.node(f"sa{i}", 730, y, 186, "cfg", "ServiceAccount", f"rag/{sa}", "in rag-*.yaml")
    f.edge((f"r{i}", "r"), (f"p{i}", "l"), "auth")
    f.edge((f"p{i}", "r"), (f"sa{i}", "l"), "auth")
for g, y in (("docs", 84), ("vec", 222), ("acc", 384)):
    f.edge(("stack", "r", 0.5), (290, y) and ("stack", "r"), "make") if False else None
f.edges.append("")
f.edge(("stack", "r", 0.25), ("bkt", "l"), "make", "creates", at=0.45)
f.edge(("stack", "r", 0.5), ("vb", "l"), "make")
f.edge(("stack", "r", 0.75), ("r0", "l"), "make")
f.legend(("make", "flow", "auth"))
f.save()

# =================================================================== Step 6: the indexer
f = Fig("k8s-indexer", 960, 470, "How rag-indexer.yaml connects to AWS and the embedder",
        "rag-indexer.yaml creates the ServiceAccount rag-indexer and a Deployment with 1 replica. EKS Pod Identity gives "
        "the Pod the IndexerRole. An upload fires an EventBridge rule that puts a message on SQS rag-ingest; the Pod long-polls "
        "the queue, reads the file from S3, gets 384 numbers per chunk from the embedder Service (key from Secret "
        "rag-models-key) and writes the vectors to S3 Vectors.")
f.node("file", 24, 26, 220, "file", "YAML", "rag-indexer.yaml", "envsubst → kubectl apply")
f.node("dep", 580, 26, 200, "work", "Deployment", "rag-indexer", "replicas: 1 · Recreate")
f.node("sa", 796, 26, 140, "cfg", "ServiceAccount", "rag-indexer", "IndexerRole")
f.edge(("file", "r"), ("dep", "l"), "make", "creates")
f.edge(("file", "t", 0.8), ("sa", "t", 0.5), "make", via=[(200, 12), (866, 12)])
f.node("bkt", 24, 196, 150, "aws", "S3", "documents", "1 upload")
f.node("rule", 214, 196, 150, "aws", "EventBridge", "rule", "object event")
f.node("q", 404, 196, 150, "aws", "SQS", "rag-ingest", "message")
f.node("pod", 600, 180, 210, "pod", "Pod", "rag-indexer", "system node · non-root", "reconciles by etag", h=90)
f.node("sec", 840, 196, 96, "cfg", "Secret", "key", "models", h=74)
f.edge(("bkt", "r"), ("rule", "l"), "flow", "", num=1, dy=-22)
f.edge(("rule", "r"), ("q", "l"), "flow")
f.edge(("q", "r"), ("pod", "l", 0.4), "flow", "long poll", num=2, at=0.2, dy=-30)
f.edge(("dep", "b", 0.5), ("pod", "t", 0.43), "make")
f.edge(("sa", "b"), ("pod", "t", 0.88), "auth", "creds", at=0.45)
f.edge(("sec", "l"), ("pod", "r", 0.5), "auth")
f.edge(("pod", "t", 0.1), ("bkt", "t"), "flow", "GetObject", num=3, via=[(621, 140), (99, 140)], at=0.55)
f.node("emb", 470, 350, 220, "svc", "Service", "embedder:8000", "chunks → 384 numbers")
f.node("vec", 716, 350, 220, "aws", "S3 Vectors", "rag-vectors/docs", "Put / Delete vectors")
f.edge(("pod", "b", 0.3), ("emb", "t", 0.7), "flow", "embed", num=4, at=0.5)
f.edge(("pod", "b", 0.8), ("vec", "t", 0.4), "flow", "store", num=5, at=0.5)
f.legend(("make", "flow", "auth"))
f.save()

# =================================================================== Step 7: rag-api
f = Fig("k8s-rag-api", 960, 520, "How rag-api.yaml connects to the models, the LLM and S3 Vectors",
        "rag-api.yaml creates the ServiceAccount rag-api, a Deployment with 2 replicas, a ClusterIP Service on port 80 and a "
        "PodDisruptionBudget (at least 1 Pod). You reach the Service with a loopback-only kubectl port-forward. Each Pod "
        "embeds the question, searches S3 Vectors (ApiRole via Pod Identity), reranks, and asks Qwen2.5-3B through the "
        "internal Envoy gateway llm-gw, using the Secrets rag-models-key and rag-llm-key.")
f.node("file", 24, 26, 210, "file", "YAML", "rag-api.yaml", "envsubst → kubectl apply")
f.node("dep", 270, 26, 200, "work", "Deployment", "rag-api", "replicas: 2")
f.node("pdb", 500, 26, 170, "cfg", "PDB", "rag-api", "minAvailable: 1")
f.node("sa", 700, 26, 236, "cfg", "ServiceAccount", "rag-api", "ApiRole via Pod Identity")
f.edge(("file", "r"), ("dep", "l"), "make")
f.node("you", 24, 196, 150, "node", "you", "localhost:8080", "port-forward")
f.node("svc", 220, 196, 160, "svc", "Service", "rag-api:80", "ClusterIP · internal")
f.group(410, 168, 264, 132, "pod", "2 Pods · system nodes", bottom=True)
f.node("p1", 424, 186, 236, "pod", "Pod", "rag-api", "FastAPI :8080 · non-root", h=64)
f.node("keys", 700, 190, 236, "cfg", "Secrets", "rag-models-key", "rag-llm-key (from ai)", h=78)
f.edge(("you", "r"), ("svc", "l"), "flow", "POST /v1/ask", dy=-24)
f.edge(("svc", "r"), ("p1", "l"), "sel")
f.edge(("dep", "b", 0.6), ("p1", "t", 0.2), "make")
f.edge(("pdb", "b", 0.4), ("p1", "t", 0.55), "sel", "keeps ≥ 1", at=0.4)
f.edge(("sa", "b", 0.05), ("p1", "t", 0.92), "auth", "creds", at=0.4)
f.edge(("keys", "l", 0.6), ("p1", "r", 0.6), "auth")
BUS = 330
f.edges.append(f'<path class="e-flow" d="M640 250 L640 {BUS}"/><path class="e-flow" d="M132 {BUS} L828 {BUS}"/>')
calls = [("e", "svc", "Service", "embedder:8000", "question → numbers", "embed"),
         ("v", "aws", "S3 Vectors", "QueryVectors", "top-10 chunks", "search"),
         ("r", "svc", "Service", "reranker:8000", "keep best 3", "rerank"),
         ("g", "svc", "Envoy gateway", "llm-gw", "→ llm (ns ai) Qwen", "answer")]
for i, (k, kind, chip, nm, d, lab) in enumerate(calls):
    x = 24 + i * 232
    f.node(k, x, 390, 216, kind, chip, nm, d)
    f.edge(("@", x + 108, BUS), (k, "t"), "flow", lab, num=i + 1, at=0.45)
f.legend(("make", "flow", "auth", "sel"))
f.save()
