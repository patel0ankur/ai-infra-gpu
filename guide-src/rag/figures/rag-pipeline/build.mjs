// The whole RAG pipeline as a two-lane production line on one bench.
// Back belt (indexing, once): document → feeder → cutter → label stamp → embedder → punched cards → card catalogue.
// Front belt (answering, every question): question → same embedder → catalogue drawer → scale → clip → LLM printer → answer.
// Build: node build.mjs [--light]   →  rag-pipeline(.html|-light.html) and a static .svg
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const SKILL = join(homedir(), ".claude/skills/anatomy");
const k = await import(join(SKILL, "kit/iso-kit.mjs"));
const { kitScript } = await import(join(SKILL, "scripts/inline-kit.mjs"));
const HERE = dirname(fileURLToPath(import.meta.url));
const theme = process.argv.includes("--light") ? "light" : "dark";

// ------------------------------------------------------------------ truth: the 14 stages, as built in this guide
const STAGES = [
  { tag: "DOCS", name: "Documents", what: "milo.txt and the other files, in an S3 bucket", lane: "back", x: -170 },
  { tag: "INGEST", name: "Ingestion", what: "an S3 event wakes rag-indexer, which reads the file", lane: "back", x: -130 },
  { tag: "CHUNK", name: "Chunking", what: "one chunk per section, up to 200 tokens", lane: "back", x: -90 },
  { tag: "ENRICH", name: "Enrichment", what: "metadata on every chunk: source, section, chunk, etag, text", lane: "back", x: -50 },
  { tag: "EMBED", name: "Embeddings", what: "bge-small on the GPU turns each chunk into numbers", lane: "back", x: -5 },
  { tag: "VECTORS", name: "Vectors", what: "384 numbers per chunk", lane: "back", x: 45 },
  { tag: "INDEX", name: "Vector index", what: "the vectors are filed in S3 Vectors, index docs", lane: "back", x: 100 },
  { tag: "QUESTION", name: "Question", what: "“What does Milo eat?” arrives at rag-api", lane: "front", x: -170 },
  { tag: "EMBED Q", name: "Query embedding", what: "the same bge-small model, the same 384-number map", lane: "front", x: -5 },
  { tag: "RETRIEVE", name: "Semantic retrieval", what: "the index returns the 10 closest chunks by meaning", lane: "front", x: 100 },
  { tag: "RERANK", name: "Reranking", what: "bge-reranker reads question + chunk together, keeps the best 3", lane: "front", x: 152 },
  { tag: "CONTEXT", name: "Relevant context", what: "3 numbered chunks + the rule + the question = the prompt", lane: "front", x: 194 },
  { tag: "LLM", name: "LLM", what: "Qwen2.5-3B on the GPU answers only from the context", lane: "front", x: 242 },
  { tag: "ANSWER", name: "Grounded answer", what: "“chicken and rice [1]” + citations to milo.txt", lane: "front", x: 288 },
];
const DWELL = 2.0; // seconds per stage on the tour

// ------------------------------------------------------------------ world (x along the line, y toward the reader, z up)
const WIDTH = 1000;
const HEIGHT = 300;
const BASE = { x: -206, y: -104, w: 530, d: 186, r: 8 };
const BASE_H = 10;
const FOOT_H = 5;
const BELT_H = 3;
const BACK = { x: -190, y: -52, w: 306, d: 16, r: 3 };   // ends at the catalogue
const FRONT = { x: -190, y: 38, w: 470, d: 16, r: 3 };   // runs to the answer tray
const BACK_Y = BACK.y + BACK.d / 2;    // −43
const FRONT_Y = FRONT.y + FRONT.d / 2; // 47
const MID = { y: -24, d: 48 };         // machines between the belts
const HEAD_Z = 26;                     // underside of the heads over the belts

const P = k.fitProjection(
  [...k.boxCorners(BASE, -BASE_H - FOOT_H, 0), [100, -24, 50], [-5, -24, 40]],
  WIDTH, HEIGHT, { pad: 14, azimuth: 82, elevation: +(process.env.EL || 40) },
);

const at = (p) => k.iso(p, P);
const S = (paths, style) => k.solidSvg(paths, style);
const L = (d, style) => k.lineSvg(d, style);
const D = (points, style) => k.dotsSvg(points, style);
const T = (x, y, z, text, opts) => k.faceTextSvg(k.topMatrix([x, y], z, P, "x"), text, opts);
const box = (plan, z, h, tone = "mid", steps = 3, bevel = 0.5, extra = {}) => S(k.slabOf(plan, z, h, P, steps, bevel), { tone, ...extra });
const rect = (cx, cy, w, d, r = 1) => ({ x: cx - w / 2, y: cy - d / 2, w, d, r });

// ------------------------------------------------------------------ bench
function bench() {
  const out = [`<path class="iso-halo" d="${k.haloOf(BASE, -BASE_H - FOOT_H, BASE_H, P)}"/>`];
  for (const [x, y] of k.corners(BASE, 24)) {
    out.push(S(k.cylinder(x, y, 7, -BASE_H - FOOT_H, 1.6, P, 28), { tone: "lo" }));
    out.push(S(k.cylinder(x, y, 5.4, -BASE_H - FOOT_H + 1.6, FOOT_H - 1.6, P, 28), { tone: "mid" }));
  }
  out.push(box(BASE, -BASE_H, BASE_H, "mid", 8, 1.6));
  out.push(L(k.planOutline(k.insetPlan(BASE, 5), 0, P), { tone: "lo" }));
  const screws = k.corners(BASE, 11);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 2.2, 0, P, 16)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => at([x, y, 0])), { size: 0.5 }));
  return out.join("");
}

function belt(plan) {
  const out = [];
  out.push(box(plan, 0, BELT_H, "lo", 6, 0.4));
  const cleats = [];
  for (let x = plan.x + 8; x < plan.x + plan.w - 6; x += 8) cleats.push(k.lineOnTop([x, plan.y + 2], [x, plan.y + plan.d - 2], BELT_H, P));
  out.push(L(cleats.join(""), { tone: "faint", free: true }));
  // end drums
  for (const x of [plan.x + 3, plan.x + plan.w - 3]) out.push(D([at([x, plan.y + plan.d / 2, BELT_H])], { size: 0.6 }));
  return out.join("");
}

// ------------------------------------------------------------------ station labels: number + short tag, engraved; the active one is drawn in hi
function labels() {
  const marks = [
    ...[0, 1, 2, 3, 5].map((i) => ({ steps: [i], text: `${i + 1} ${STAGES[i].tag}`, x: STAGES[i].x, y: -28 })),
    { steps: [7], text: "8 QUESTION", x: STAGES[7].x, y: 64 },
    { steps: [4, 8], text: "5 · 9 EMBED", x: STAGES[4].x, y: 64 },
    { steps: [6, 9], text: "7 · 10 INDEX", x: STAGES[6].x, y: 64 },
    ...[10, 11, 12, 13].map((i) => ({ steps: [i], text: `${i + 1} ${STAGES[i].tag}`, x: STAGES[i].x + (i === 13 ? 8 : 0), y: 64 })),
  ];
  return marks.map((m) => `<g data-label="${m.steps.join(" ")}">${T(m.x, m.y, 0, m.text, { size: 6, tone: "lo", anchor: "middle" })}</g>`).join("");
}

// ------------------------------------------------------------------ a machine that stands behind a belt and reaches over it with a head
// side = -1: body behind the back belt; +1: body between the belts, reaching forward; returns { body, head }
function overhead(i, cx, side, { bodyW = 30, bodyH = 28, tool }) {
  const beltY = side < 0 ? BACK_Y : FRONT_Y;
  const body = side < 0 ? rect(cx, -78, bodyW, 26, 2) : rect(cx, MID.y + MID.d / 2, bodyW, 18, 2);
  const armFrom = side < 0 ? body.y + body.d - 2 : body.y + body.d - 2;
  const armTo = beltY + 6;
  const arm = side < 0 ? { x: cx - 4, y: body.y + 8, w: 8, d: armTo - body.y - 8, r: 1.5 } : { x: cx - 4, y: armFrom, w: 8, d: armTo - armFrom, r: 1.5 };
  const head = rect(cx, beltY, 16, 14, 2);
  let bodySvg = box(body, 0, bodyH, "mid", 4, 0.8);
  bodySvg += D(k.corners(body, 3).map(([x, y]) => at([x, y, bodyH])), { size: 0.45 });
  let headSvg = box(arm, bodyH - 6, 6, "mid", 3, 0.5);
  headSvg += box(head, HEAD_Z, 9, "mid", 3, 0.6);
  headSvg += D([at([cx, beltY, HEAD_Z + 9])], { size: 0.5 });
  headSvg += `<g data-tool="${i}">${tool(cx, beltY)}</g>`;
  return { body: bodySvg, head: headSvg };
}

// tools hanging under heads (drawn at rest, the page lowers them when the stage is active)
const rollers = (cx, cy) => S(k.slabOf(rect(cx - 3.5, cy, 4, 12, 2), 13, 11, P, 4, 0.4), { tone: "hi" }) + S(k.slabOf(rect(cx + 3.5, cy, 4, 12, 2), 13, 11, P, 4, 0.4), { tone: "hi" });
const blade = (cx, cy) => S(k.slabOf(rect(cx, cy, 1.4, 13, 0.3), 9, 15, P, 2), { tone: "hi" });
const stamp = (cx, cy) => S(k.cylinder(cx, cy, 2, 14, 10, P, 16), { tone: "mid", crease: "none" }) + S(k.cylinder(cx, cy, 5, 10, 4, P, 28, 0.4), { tone: "hi" });
const printHead = (cx, cy) => S(k.slabOf(rect(cx, cy, 10, 10, 1), 12, 12, P, 3, 0.5), { tone: "hi" }) + D([at([cx - 2, cy, 12]), at([cx + 2, cy, 12])], { size: 0.4, tone: "lo" });
const clip = (cx, cy) => S(k.slabOf(rect(cx, cy, 12, 4, 1), 12, 12, P, 3, 0.4), { tone: "hi" });
const pan = (cx, cy) => S(k.cylinder(cx, cy, 1.4, 16, 8, P, 12), { tone: "mid", crease: "none" }) + S(k.cylinder(cx, cy, 6.5, 13, 3, P, 32, 0.4), { tone: "hi" });

// ------------------------------------------------------------------ special machines
function docsBin() {
  const [cx, cy] = [STAGES[0].x, -74];
  let svg = S(k.cylinder(cx, cy, 15, 0, 3, P, 40, 0.5), { tone: "mid" });
  svg += S(k.cylinder(cx, cy, 14, 3, 19, P, 40, 0.6), { tone: "mid" });
  svg += L(k.ring(cx, cy, 12.5, 22, P, 40), { tone: "lo" });
  // sheets standing in the bin
  for (const [dx, h] of [[-5, 8], [-1.5, 10], [2, 7], [5.5, 9]]) svg += box(rect(cx + dx, cy, 1.2, 16, 0.3), 22, h, "hi", 2, 0);
  svg += T(cx, cy + 20, 0, "S3 bucket", { size: 3.6, tone: "lo", anchor: "middle" });
  // chute down to the belt
  svg += box({ x: cx - 7, y: cy + 15, w: 14, d: BACK.y - cy - 15 + 2, r: 1 }, 2, 3, "mid", 2, 0.3);
  return svg;
}

const BLADES = 8;
const bladesAt = (cx, cy, r, z, spin) => {
  const paths = [];
  for (let i = 0; i < BLADES; i++) {
    const a = spin + (i / BLADES) * Math.PI * 2;
    const pts = [];
    for (let s = 0; s <= 5; s++) { const rr = 4 + (s / 5) * (r - 4); const t = a + (s / 5) * 0.6; pts.push([cx + Math.cos(t) * rr, cy + Math.sin(t) * rr]); }
    paths.push(k.onTop(pts, z, P));
  }
  return paths.join("");
};

// a GPU box between the belts: fan on top, heads reaching one or both belts
function gpuBox(i, cx, { w, label, heads }) {
  const top = 26;
  const body = { x: cx - w / 2, y: MID.y, w, d: MID.d, r: 3 };
  const fan = [cx, MID.y + MID.d / 2];
  const fanR = Math.min(w, MID.d) / 2 - 5;
  let back = "", bodySvg = "", front = "";
  if (heads.includes("back")) {
    const arm = { x: cx - 4, y: BACK_Y - 6, w: 8, d: MID.y - BACK_Y + 8, r: 1.5 };
    back += box(arm, top - 6, 6, "mid", 3, 0.5) + box(rect(cx, BACK_Y, 16, 14, 2), HEAD_Z, 9, "mid", 3, 0.6) + `<g data-tool="${heads.indexOf("back") === 0 ? i[0] : i[1]}">${printHead(cx, BACK_Y)}</g>`;
  }
  bodySvg += `<path class="iso-halo" d="${k.haloOf(body, 0, top, P)}"/>`;
  bodySvg += box(body, 0, top, "mid", 5, 1);
  const vents = [];
  for (let x = body.x + 6; x < body.x + w - 5; x += 3.2) vents.push(k.segment([x, MID.y + MID.d, 6], [x, MID.y + MID.d, top - 6], P));
  bodySvg += L(vents.join(""), { tone: "lo", free: true });
  bodySvg += L(k.ring(fan[0], fan[1], fanR + 2.5, top, P, 48), { tone: "lo" }) + L(k.ring(fan[0], fan[1], fanR, top, P, 48), { tone: "mid" });
  bodySvg += `<path data-fan="${i.join("-")}" class="iso-line" data-tone="mid" d="${bladesAt(fan[0], fan[1], fanR, top - 0.4, 0)}"/>`;
  bodySvg += S(k.cylinder(fan[0], fan[1], 4.5, top - 1, 2.2, P, 28, 0.4), { tone: "mid" });
  bodySvg += D(k.corners(body, 3.5).map(([x, y]) => at([x, y, top])), { size: 0.45 });
  bodySvg += T(body.x + 4, MID.y + 5.5, top, label, { size: 3.6, tone: "lo" });
  if (heads.includes("front")) {
    const arm = { x: cx - 4, y: MID.y + MID.d - 2, w: 8, d: FRONT_Y + 6 - (MID.y + MID.d - 2), r: 1.5 };
    front += box(arm, top - 6, 6, "mid", 3, 0.5) + box(rect(cx, FRONT_Y, 16, 14, 2), HEAD_Z, 9, "mid", 3, 0.6) + `<g data-tool="${i[i.length - 1]}">${printHead(cx, FRONT_Y)}</g>`;
  }
  return { back, body: bodySvg, front };
}

// the card catalogue: the vector index. The back belt files cards in; a drawer slides out to the front belt.
const CAB = { x: STAGES[6].x - 26, y: MID.y, w: 52, d: MID.d - 4, r: 2 };
const CAB_H = 46;
function cabinet() {
  let svg = `<path class="iso-halo" d="${k.haloOf(CAB, 0, CAB_H, P)}"/>`;
  svg += box(CAB, 0, CAB_H, "mid", 4, 1);
  svg += box(k.insetPlan(CAB, -1.2), CAB_H, 2, "mid", 4, 0.6);
  // drawer fronts on the face toward the reader: 3 columns × 4 rows, each with a pull and a label slot
  const face = CAB.y + CAB.d;
  const lines = [];
  for (let c = 0; c <= 3; c++) lines.push(k.segment([CAB.x + 3 + c * 15.3, face, 3], [CAB.x + 3 + c * 15.3, face, CAB_H - 3], P));
  for (let r = 0; r <= 4; r++) lines.push(k.segment([CAB.x + 3, face, 3 + r * 10], [CAB.x + CAB.w - 3, face, 3 + r * 10], P));
  svg += L(lines.join(""), { tone: "lo" });
  const pulls = [];
  for (let c = 0; c < 3; c++) for (let r = 0; r < 4; r++) if (!(c === 1 && r === 1)) pulls.push(at([CAB.x + 3 + c * 15.3 + 7.65, face, 3 + r * 10 + 4]));
  svg += D(pulls, { size: 0.7, tone: "mid" });
  svg += T(CAB.x + 4, CAB.y + 6, CAB_H + 2, "S3 Vectors · docs", { size: 3.6, tone: "lo" });
  // filing slot fed by the back belt
  svg += box({ x: CAB.x + 18, y: BACK.y + 1, w: 16, d: CAB.y - BACK.y + 1, r: 1 }, 2, 4, "mid", 2, 0.3);
  return svg;
}
// the drawer that slides out (built closed; the page moves it toward the reader)
const DRAWER = { x: CAB.x + 3 + 15.3 + 0.6, y: CAB.y + 4, w: 14.1, d: CAB.d - 4, r: 0.5 };
function drawer() {
  let svg = box(DRAWER, 13.6, 9.2, "hi", 2, 0.3);
  const cards = [];
  for (let i = 0; i < 10; i++) cards.push(k.lineOnTop([DRAWER.x + 2, DRAWER.y + DRAWER.d - 3 - i * 2.4], [DRAWER.x + DRAWER.w - 2, DRAWER.y + DRAWER.d - 3 - i * 2.4], 22.8, P));
  svg += L(cards.join(""), { tone: "lo" });
  svg += D([at([DRAWER.x + DRAWER.w / 2, DRAWER.y + DRAWER.d, 18.2])], { size: 0.8, tone: "lit" });
  return svg;
}
const DRAWER_OUT = 16;
// the drawer only shows where it has left the cabinet: clip to the space in front of the cabinet's face
const hull = (pts) => { pts = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); const lo = [], hi = []; for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); } for (const p of [...pts].reverse()) { while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); } return [...lo.slice(0, -1), ...hi.slice(0, -1)]; };
const FACE_Y = CAB.y + CAB.d;
const DRAWER_CLIP = hull(k.boxCorners({ x: DRAWER.x - 1, y: FACE_Y, w: DRAWER.w + 2, d: DRAWER_OUT + 4 }, 13, 24).map((p) => k.iso(p, P)));

// punched cards rack (vectors) behind the back belt
function vectorsRack() {
  const cx = STAGES[5].x;
  const plan = rect(cx, -76, 26, 20, 2);
  let svg = box(plan, 0, 6, "mid", 3, 0.6);
  for (let i = 0; i < 5; i++) {
    const card = rect(cx - 8 + i * 4, -76, 1.2, 16, 0.2);
    svg += box(card, 6, 12, "hi", 2, 0);
  }
  svg += T(cx, -62, 0, "[0.021, −0.113, …]", { size: 3.4, tone: "lo", anchor: "middle" });
  return svg;
}

// the reranker: a weighing scale with a dial; its pan reaches over the front belt
const DIAL = [STAGES[10].x, -2];
function scale() {
  const cx = STAGES[10].x;
  const m = overhead(10, cx, 1, { bodyW: 26, bodyH: 18, tool: pan });
  let body = box(rect(cx, -2, 28, 30, 3), 0, 14, "mid", 4, 0.8);
  body += S(k.cylinder(DIAL[0], DIAL[1], 12, 14, 3, P, 48, 0.5), { tone: "hi" });
  const t = k.radialTicks(DIAL[0], DIAL[1], 11, 20, 5, 17, [1.3, 2.6], P, -Math.PI * 0.75, Math.PI * 1.5);
  body += L(t.minor, { tone: "lo" }) + L(t.major, { tone: "mid" });
  body += D([at([DIAL[0], DIAL[1], 17])], { size: 0.6, tone: "lit" });
  return { body: m.body + body, head: m.head };
}
const needleAt = (cx, cy, z, v) => { const a = -Math.PI * 0.75 + v * Math.PI * 1.5; return k.lineOnTop([cx, cy], [cx + Math.sin(a) * 9, cy - Math.cos(a) * 9], z, P); };

function answerTray() {
  const cx = STAGES[13].x;
  const plan = rect(cx + 8, FRONT_Y, 30, 24, 2);
  let svg = box(plan, 0, 3, "mid", 3, 0.4);
  for (const side of [plan.y, plan.y + plan.d - 1.6]) svg += box({ x: plan.x, y: side, w: plan.w, d: 1.6, r: 0.4 }, 3, 3, "mid", 2, 0);
  svg += box({ x: plan.x + plan.w - 1.6, y: plan.y, w: 1.6, d: plan.d, r: 0.4 }, 3, 3, "mid", 2, 0);
  return svg;
}

function questionTray() {
  const cx = STAGES[7].x;
  const plan = rect(cx, 0, 34, 28, 2);
  let svg = box(plan, 0, 8, "mid", 3, 0.6);
  svg += box(rect(cx, 0, 24, 18, 1), 8, 1.2, "hi", 2, 0.2);
  svg += T(cx, 2, 9.2, "?", { size: 9, tone: "mid", anchor: "middle" });
  svg += box({ x: cx - 6, y: plan.y + plan.d, w: 12, d: FRONT.y - plan.y - plan.d + 2, r: 1 }, 2, 3, "mid", 2, 0.3);
  return svg;
}

// ------------------------------------------------------------------ carriers (what rides the belts), one group per form, built at x = 0
const sheet = (w, d, z, tone = "hi") => box(rect(0, 0, w, d, 0.6), z, 1, tone, 2, 0);
const textLines = (w, d, z, n) => L(Array.from({ length: n }, (_, i) => k.lineOnTop([-w / 2 + 2, -d / 2 + 3 + i * 2.4], [w / 2 - 2 - (i % 2) * 3, -d / 2 + 3 + i * 2.4], z, P)).join(""), { tone: "lo", free: true });
const punched = (cx, w, d, z) => D(Array.from({ length: 6 }, (_, i) => at([cx - w / 2 + 2 + (i % 3) * ((w - 4) / 2), -d / 2 + 3 + Math.floor(i / 3) * 4 + (i % 2), z])), { size: 0.55, tone: "lo" });
const tiles = (z, extra) => [-8, 0, 8].map((dx) => box(rect(dx, 0, 6.5, 11, 0.5), z, 1, "hi", 2, 0) + extra(dx, z + 1)).join("");
const FORMS = {
  doc: () => sheet(22, 13, BELT_H) + textLines(22, 13, BELT_H + 1, 4),
  chunks: () => tiles(BELT_H, (dx, z) => L(k.lineOnTop([dx - 2, -2], [dx + 2, -2], z, P) + k.lineOnTop([dx - 2, 1], [dx + 1.5, 1], z, P), { tone: "lo", free: true })),
  tagged: () => tiles(BELT_H, (dx, z) => box(rect(dx, -6.3, 3, 2.2, 0.4), z - 1, 1, "mid", 2, 0) + L(k.lineOnTop([dx - 2, 1], [dx + 2, 1], z, P), { tone: "lo", free: true })),
  vectors: () => tiles(BELT_H, (dx, z) => D([[-1.6, -2.5], [1.4, -1], [-1, 1.5], [1.6, 3]].map(([a, b]) => at([dx + a, b, z])), { size: 0.55, tone: "lo" })),
  question: () => sheet(14, 10, BELT_H) + T(0, 1.5, BELT_H + 1, "?", { size: 6, tone: "mid", anchor: "middle" }),
  qvec: () => sheet(14, 10, BELT_H) + punched(0, 14, 10, BELT_H + 1),
  ten: () => sheet(14, 10, BELT_H) + Array.from({ length: 10 }, (_, i) => box(rect(14, 0, 10, 10, 0.4), BELT_H + i * 0.9, 0.9, i === 9 ? "hi" : "mid", 2, 0)).join(""),
  three: () => sheet(14, 10, BELT_H) + Array.from({ length: 3 }, (_, i) => box(rect(14, 0, 10, 10, 0.4), BELT_H + i * 0.9, 0.9, i === 2 ? "hi" : "mid", 2, 0)).join(""),
  bundle: () => [0, 1, 2, 3].map((i) => box(rect(0, 0, 16, 11, 0.5), BELT_H + i * 0.9, 0.9, i === 3 ? "hi" : "mid", 2, 0)).join("") + box(rect(0, -5.5, 6, 2.4, 0.5), BELT_H, 5, "lit", 2, 0.2),
  answer: () => sheet(18, 13, BELT_H) + textLines(18, 13, BELT_H + 1, 3) + box(rect(10.2, -2, 2.4, 3.2, 0.4), BELT_H, 1, "mid", 2, 0) + box(rect(10.2, 2.5, 2.4, 3.2, 0.4), BELT_H, 1, "mid", 2, 0),
};
const BACK_FORMS = ["doc", "doc", "chunks", "tagged", "vectors", "vectors", "vectors"];
const FRONT_FORMS = ["question", "qvec", "ten", "three", "bundle", "answer", "answer"];
const carrier = (lane, forms) => `<g data-carrier="${lane}">${[...new Set(forms)].map((f) => `<g data-form="${f}"${f === forms[0] ? "" : ' style="display:none"'}>${FORMS[f]()}</g>`).join("")}</g>`;

// ------------------------------------------------------------------ assemble, back to front
const ingest = overhead(1, STAGES[1].x, -1, { tool: rollers });
const chunk = overhead(2, STAGES[2].x, -1, { tool: blade });
const enrich = overhead(3, STAGES[3].x, -1, { tool: stamp });
const embedder = gpuBox([4, 8], STAGES[4].x, { w: 44, label: "bge-small · GPU", heads: ["back", "front"] });
const rerank = scale();
const ctx = overhead(11, STAGES[11].x, 1, { bodyW: 24, bodyH: 20, tool: clip });
const llm = gpuBox([12], STAGES[12].x, { w: 44, label: "Qwen2.5-3B · GPU", heads: ["front"] });

const svgBody = [
  bench(),
  belt(BACK),
  docsBin(), ingest.body, chunk.body, enrich.body, vectorsRack(),
  `<g data-lane="back">${carrier("back", BACK_FORMS)}</g>`,
  ingest.head, chunk.head, enrich.head,
  embedder.back,
  labels(),
  questionTray(), embedder.body, cabinet(), `<clipPath id="rp-drawer-clip"><path d="M${DRAWER_CLIP.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join("L")}Z"/></clipPath><g clip-path="url(#rp-drawer-clip)"><g data-part="drawer">${drawer()}</g></g>`, rerank.body, ctx.body, llm.body,
  belt(FRONT), answerTray(),
  `<g data-lane="front">${carrier("front", FRONT_FORMS)}</g>`,
  embedder.front, rerank.head, ctx.head, llm.front,
  `<path data-part="needle" class="iso-line" data-tone="lit" data-free="" d="${needleAt(DIAL[0], DIAL[1], 17.2, 0)}" style="stroke-width:1.1"/>`,
];

const LABEL = "The whole RAG pipeline as a two-lane production line. Back belt, indexing, done once per document: " + STAGES.slice(0, 7).map((s, i) => `${i + 1} ${s.name}, ${s.what}`).join("; ") + ". Front belt, answering, every question: " + STAGES.slice(7).map((s, i) => `${i + 8} ${s.name}, ${s.what}`).join("; ") + ". One embedder serves both belts, and the card catalogue in the middle is where the two lanes meet.";
const svg = k.figureSvg({ width: WIDTH, height: HEIGHT, label: LABEL, body: svgBody });

// ------------------------------------------------------------------ live
const live = `
const P = ${JSON.stringify(P)};
const STAGES = ${JSON.stringify(STAGES.map(({ name, what, lane, x }) => ({ name, what, lane, x })))};
const BACK_FORMS = ${JSON.stringify(BACK_FORMS)}, FRONT_FORMS = ${JSON.stringify(FRONT_FORMS)};
const DWELL = ${DWELL}, DRAWER_OUT = ${DRAWER_OUT}, DIAL = ${JSON.stringify(DIAL)}, BLADES = ${BLADES};
const FANS = { "4-8": [${STAGES[4].x}, 0, ${44 / 2 - 5}, 25.6], "12": [${STAGES[12].x}, 0, ${44 / 2 - 5}, 25.6] };
const stage = document.querySelector(".iso-stage");
const svg = stage.querySelector("svg");
const lanes = { back: svg.querySelector('[data-carrier="back"]'), front: svg.querySelector('[data-carrier="front"]') };
const tools = {}; svg.querySelectorAll("[data-tool]").forEach((el) => (tools[el.dataset.tool] = el));
const labelEls = [...svg.querySelectorAll("[data-label]")];
const drawerEl = svg.querySelector('[data-part="drawer"]');
const needle = svg.querySelector('[data-part="needle"]');
const fans = {}; svg.querySelectorAll("[data-fan]").forEach((el) => (fans[el.dataset.fan] = el));
const legendItems = [...document.querySelectorAll("[data-step]")];
const readout = document.querySelector("[data-readout]");
const still = matchMedia("(prefers-reduced-motion: reduce)");
const bladesAt = ${bladesAt.toString().replaceAll("k.", "")};
const needleAt = ${needleAt.toString().replaceAll("k.", "")};
const BACK_START = STAGES[0].x, FRONT_START = STAGES[7].x;
let step = 0, shown = -1, clock = 0, touring = true, visible = false, frame = 0, last = 0, idleTimer = 0;
const pos = { back: BACK_START, front: FRONT_START }, fade = { back: 1, front: 1 };
const press = {}; let drawerAt = 0, dial = 0, spin = 0;
function laneTarget(lane) {
  if (lane === "back") return step <= 6 ? STAGES[step].x : STAGES[6].x;
  return step >= 7 ? STAGES[step].x : FRONT_START;
}
function setForm(lane, form) { lanes[lane].querySelectorAll("[data-form]").forEach((g) => (g.style.display = g.dataset.form === form ? "" : "none")); }
function show() {
  if (shown === step) return;
  shown = step;
  setForm("back", BACK_FORMS[Math.min(step, 6)]);
  setForm("front", FRONT_FORMS[Math.max(step - 7, 0)]);
  labelEls.forEach((g) => g.querySelector("text").setAttribute("data-tone", g.dataset.label.split(" ").map(Number).includes(step) ? "hi" : "lo"));
  Object.entries(tools).forEach(([i, g]) => g.querySelectorAll(".iso-solid").forEach((s) => (+i === step ? s.setAttribute("data-lit", "") : s.removeAttribute("data-lit"))));
  legendItems.forEach((li) => li.toggleAttribute("data-on", +li.dataset.step === step));
  const s = STAGES[step];
  const text = (step + 1) + " · " + s.name;
  readout.textContent = text;
  stage.setAttribute("aria-valuenow", String(step + 1));
  stage.setAttribute("aria-valuetext", text);
}
const follow = (v, to, dt, tau) => (still.matches ? to : v + (to - v) * (1 - Math.exp(-dt / tau)));
function tick(now) {
  const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
  last = now;
  if (touring) { clock += dt; const next = Math.floor(clock / DWELL) % STAGES.length; if (next !== step) { step = next; } }
  show();
  for (const lane of ["back", "front"]) {
    const to = laneTarget(lane);
    if (to < pos[lane] - 40) { pos[lane] = to; fade[lane] = 0; }    // a new item starts at the beginning
    pos[lane] = follow(pos[lane], to, dt, 0.35);
    fade[lane] = follow(fade[lane], 1, dt, 0.25);
    lanes[lane].setAttribute("transform", translateAlong(P, [pos[lane], lane === "back" ? ${BACK_Y} : ${FRONT_Y}, 0]));
    lanes[lane].style.opacity = fade[lane].toFixed(3);
  }
  const arrived = (lane) => Math.abs(pos[lane] - laneTarget(lane)) < 1.5;
  for (const i in tools) {
    const on = +i === step && arrived(STAGES[i].lane);
    press[i] = follow(press[i] || 0, on ? 1 : 0, dt, 0.12);
    tools[i].setAttribute("transform", translateAlong(P, [0, 0, -press[i] * 7]));
  }
  drawerAt = follow(drawerAt, step === 9 || step === 10 ? 1 : 0, dt, 0.3);
  drawerEl.setAttribute("transform", translateAlong(P, [0, drawerAt * DRAWER_OUT, 0]));
  dial = follow(dial, step === 10 && arrived("front") ? 0.78 : step > 10 ? 0.78 : 0.05, dt, 0.4);
  needle.setAttribute("d", needleAt(DIAL[0], DIAL[1], 17.2, dial));
  if (!still.matches) {
    spin += dt * 6;
    fans["4-8"].setAttribute("d", bladesAt(FANS["4-8"][0], 0, FANS["4-8"][2], FANS["4-8"][3], step === 4 || step === 8 ? spin : spin * 0.15));
    fans["12"].setAttribute("d", bladesAt(FANS["12"][0], 0, FANS["12"][2], FANS["12"][3], step === 12 ? spin : spin * 0.15));
  }
  frame = visible ? requestAnimationFrame(tick) : 0;
}
const run = () => { if (!frame && visible) { last = 0; frame = requestAnimationFrame(tick); } };
const steer = (to) => {
  touring = false; step = to;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { touring = !still.matches; clock = step * DWELL; run(); }, 5000);
  run();
};
new IntersectionObserver((entries) => { visible = entries[entries.length - 1].isIntersecting; if (visible) run(); }, { rootMargin: "120px 0px" }).observe(stage);
if (still.matches) touring = false;
stage.addEventListener("pointermove", (event) => {
  const box = svg.getBoundingClientRect();
  const fx = (event.clientX - box.left) / box.width, fy = (event.clientY - box.top) / box.height;
  const lane = fy < 0.5 ? "back" : "front";
  let best = 0, bestD = 1e9;
  STAGES.forEach((s, i) => { if (s.lane !== lane) return; const p = iso([s.x, lane === "back" ? ${BACK_Y} : ${FRONT_Y}, 0], P); const d = Math.abs(p[0] / ${WIDTH} - fx); if (d < bestD) { bestD = d; best = i; } });
  if (touring || best !== step) steer(best);
});
legendItems.forEach((li) => li.addEventListener("pointerenter", () => steer(+li.dataset.step)));
stage.addEventListener("keydown", (event) => {
  let to = null;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") to = (step + 1) % STAGES.length;
  if (event.key === "ArrowLeft" || event.key === "ArrowUp") to = (step + STAGES.length - 1) % STAGES.length;
  if (event.key === "Home") to = 0;
  if (event.key === "End") to = STAGES.length - 1;
  if (to === null) return;
  event.preventDefault();
  steer(to);
});
show();
`;

const CSS = `
.rp-steps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 22px;margin:0 0 10px;padding:0;list-style:none;font-size:12.5px;line-height:1.45}
.rp-steps li{display:flex;gap:8px;padding:2px 6px;border-radius:4px;cursor:default}
.rp-steps li b{font-weight:600;color:var(--anatomy-strong);min-width:1.6em;text-align:right}
.rp-steps li[data-on]{background:color-mix(in srgb,var(--anatomy-strong) 10%,transparent)}
.rp-steps li[data-on] span{color:var(--anatomy-strong)}
.rp-steps .rp-lane{grid-column:span 1;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--anatomy-muted);padding-top:4px}
@media (max-width:640px){.rp-steps{grid-template-columns:1fr}}
`;
const col = (from, to, title) => `<li class="rp-lane">${title}</li>` + STAGES.slice(from, to).map((s, j) => `<li data-step="${from + j}"><b>${from + j + 1}</b><span>${s.name}: ${s.what}</span></li>`).join("");
// two columns: indexing on the left, answering on the right, row by row
const rows = [];
const left = [`<li class="rp-lane">Indexing · once per document</li>`, ...STAGES.slice(0, 7).map((s, j) => `<li data-step="${j}"><b>${j + 1}</b><span>${s.name}: ${s.what}</span></li>`)];
const right = [`<li class="rp-lane">Answering · every question</li>`, ...STAGES.slice(7).map((s, j) => `<li data-step="${7 + j}"><b>${8 + j}</b><span>${s.name}: ${s.what}</span></li>`)];
for (let r = 0; r < Math.max(left.length, right.length); r++) rows.push(left[r] || "<li></li>", right[r] || "<li></li>");
void col;

let body = k.plateHtml({
  fig: "Fig 2",
  title: "The whole pipeline",
  hint: "Hover a station",
  readout: `1 · ${STAGES[0].name}`,
  caption: "The back belt fills the vector index once per document; the front belt runs on every question. One embedder serves both belts, so the question's numbers land on the same map as the chunks, and the two lanes meet at the card catalogue: semantic retrieval pulls the closest cards from the drawer.",
  body: `<div class="iso-stage" tabindex="0" role="slider" aria-label="RAG pipeline: arrow keys step through the 14 stages" aria-valuemin="1" aria-valuemax="14" aria-valuenow="1">${svg}</div>`,
});
body = body.replace('<span class="iso-caption">', `<ol class="rp-steps">${rows.join("")}</ol><span class="iso-caption">`);
body = `<style>${CSS}</style>` + body;

const name = theme === "light" ? "rag-pipeline-light" : "rag-pipeline";
writeFileSync(join(HERE, `${name}.html`), k.pageHtml({ title: "The whole RAG pipeline", theme, body, script: kitScript() + live }));
writeFileSync(join(HERE, `${name}.svg`), k.figureSvg({ width: WIDTH, height: HEIGHT, label: LABEL, body: svgBody, standalone: theme }));
console.log("wrote", `${name}.html`, `${name}.svg`);
