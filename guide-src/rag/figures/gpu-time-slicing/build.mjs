// GPU time-slicing drawn as the real card: an NVIDIA A10G on a bench mat, shroud cut back to show
// the GPU chip and its 12 memory chips. The chip runs one model at a time (its colour shows whose
// slice it is); each model keeps its own fixed share of memory, shown to scale on the bar in front.
// Build: node build.mjs [--light]   →  gpu-time-slicing(.html|-light.html) and a static .svg
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const SKILL = join(homedir(), ".claude/skills/anatomy");
const k = await import(join(SKILL, "kit/iso-kit.mjs"));
const { kitScript } = await import(join(SKILL, "scripts/inline-kit.mjs"));

const HERE = dirname(fileURLToPath(import.meta.url));
const theme = process.argv.includes("--light") ? "light" : "dark";

// ------------------------------------------------------------------ truth (nvidia-smi on the node)
const GPU_MIB = 23028;
const MODELS = [
  { name: "Qwen2.5-3B", short: "Qwen2.5-3B (LLM)", mib: 13444 },
  { name: "bge-small", short: "bge-small (embedder)", mib: 546 },
  { name: "bge-reranker-base", short: "bge-reranker-base (reranker)", mib: 1388 },
];
const USED = MODELS.reduce((sum, m) => sum + m.mib, 0); // 15,378
const FREE = GPU_MIB - USED;
const fmt = (n) => n.toLocaleString("en-US");
const DWELL = 1.8;  // seconds per slice in the figure (real slices are milliseconds)
const SWITCH = 0.3; // context switch between slices

// ------------------------------------------------------------------ world (x along the card, y toward the reader, z up)
const WIDTH = 640;
const HEIGHT = 360;
const MAT = { x: -150, y: -68, w: 300, d: 178, r: 6 };
const PCB = { x: -126, y: -50, w: 250, d: 100, r: 3 };
const PCB_Z = 6;
const PCB_TOP = 8;
const SHROUD = { x: -122, y: -47, w: 104, d: 94, r: 4 };
const SHROUD_TOP = 30;
const FAN = [-70, 0];
const FAN_R = 37;
const DIE_C = [40, -4];
const BRACKET_X = -130;
const BRACKET_TOP = 44;

const BAR = { x: -125, y: 72, w: 250, d: 10, r: 1.2 }; // 250 units = 23,028 MiB
const PER_MIB = BAR.w / GPU_MIB;
const BAR_Z = 1;
const BLOCK_H = 5;

const P = k.fitProjection(
  [...k.boxCorners(MAT, -3, 0), [BRACKET_X - 9, -50, BRACKET_TOP], [BRACKET_X, 50, BRACKET_TOP], [-122, -47, SHROUD_TOP]],
  WIDTH,
  HEIGHT,
  { pad: 14, azimuth: 65 },
);

const at = (point) => k.iso(point, P);
const S = (paths, style) => k.solidSvg(paths, style);
const L = (d, style) => k.lineSvg(d, style);
const D = (points, style) => k.dotsSvg(points, style);
const T = (x, y, z, text, opts) => k.faceTextSvg(k.topMatrix([x, y], z, P, "x"), text, opts);
const depth = (x, y, z = 0) => k.depthOf([x, y, z], P);

// ------------------------------------------------------------------ bench mat
function mat() {
  const out = [`<path class="iso-halo" d="${k.haloOf(MAT, -3, 3, P)}"/>`];
  out.push(S(k.slabOf(MAT, -3, 3, P, 6, 0.8), { tone: "lo" }));
  out.push(L(k.planOutline(k.insetPlan(MAT, 5), 0, P), { tone: "faint" }));
  const screws = k.corners(MAT, 10);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 2.2, 0, P, 16)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => at([x, y, 0])), { size: 0.5 }));
  return out.join("");
}

// ------------------------------------------------------------------ the board
function board() {
  const out = [];
  // four standoffs under the mounting holes
  const holes = k.corners(PCB, 7);
  for (const [x, y] of [...holes].sort((a, b) => depth(...a) - depth(...b)))
    out.push(S(k.cylinder(x, y, 3, 0, PCB_Z, P, 20), { tone: "mid" }));
  out.push(`<path class="iso-halo" d="${k.haloOf(PCB, PCB_Z, 2, P)}" style="filter:blur(4px)"/>`);
  out.push(S(k.slabOf(PCB, PCB_Z, PCB_TOP - PCB_Z, P, 4, 0.3), { tone: "mid" }));
  // PCIe edge connector (gold fingers) with its key notch, on the reader's edge
  for (const tab of [{ x: -46, y: 50, w: 30, d: 6, r: 0.6 }, { x: -12, y: 50, w: 76, d: 6, r: 0.6 }]) {
    out.push(S(k.slabOf(tab, PCB_Z, PCB_TOP - PCB_Z, P, 2), { tone: "mid", crease: "none" }));
    const fingers = [];
    for (let x = tab.x + 1.6; x < tab.x + tab.w - 1; x += 2.2) fingers.push(k.lineOnTop([x, 51], [x, 55.2], PCB_TOP, P));
    out.push(L(fingers.join(""), { tone: "lo" }));
  }
  // silkscreen: board outline, mounting rings, the card's name
  out.push(L(k.planOutline(k.insetPlan(PCB, 2.5), PCB_TOP, P, 4), { tone: "faint" }));
  out.push(L(holes.map(([x, y]) => k.ring(x, y, 2.6, PCB_TOP, P, 16)).join(""), { tone: "lo" }));
  out.push(D(holes.map(([x, y]) => at([x, y, PCB_TOP])), { size: 0.55, tone: "lo" }));
  out.push(T(22, 46, PCB_TOP, "NVIDIA A10G · 24 GB GDDR6", { size: 3.4, tone: "mid" }));
  return out.join("");
}

// ------------------------------------------------------------------ heatsink shroud with its fan (cut back at x = −18)
function shroud() {
  const out = [];
  out.push(S(k.slabOf(SHROUD, PCB_TOP, SHROUD_TOP - PCB_TOP, P, 6, 1.2), { tone: "mid" }));
  // heatsink fins seen through the open end and the side vent
  const endX = SHROUD.x + SHROUD.w;
  const fins = [];
  for (let y = SHROUD.y + 5; y < SHROUD.y + SHROUD.d - 4; y += 3) fins.push(k.segment([endX, y, PCB_TOP + 3], [endX, y, SHROUD_TOP - 3], P));
  out.push(L(fins.join(""), { tone: "lo", free: true }));
  const vent = [];
  for (let x = SHROUD.x + 10; x < endX - 8; x += 4) vent.push(k.segment([x, SHROUD.y + SHROUD.d, PCB_TOP + 6], [x, SHROUD.y + SHROUD.d, SHROUD_TOP - 6], P));
  out.push(L(vent.join(""), { tone: "lo", free: true }));
  // top: fan opening, guard ring, screws, name plate
  out.push(L(k.ring(FAN[0], FAN[1], FAN_R + 3, SHROUD_TOP, P, 64), { tone: "lo" }));
  out.push(L(k.ring(FAN[0], FAN[1], FAN_R, SHROUD_TOP, P, 64), { tone: "mid" }));
  out.push(D(k.corners(SHROUD, 5).map(([x, y]) => at([x, y, SHROUD_TOP])), { size: 0.5 }));
  return out.join("");
}

const BLADES = 9;
const bladesAt = (spin) => {
  const paths = [];
  for (let i = 0; i < BLADES; i++) {
    const a = spin + (i / BLADES) * Math.PI * 2;
    const pts = [];
    for (let s = 0; s <= 6; s++) {
      const r = 10 + (s / 6) * (FAN_R - 10);
      const t = a + (s / 6) * 0.55;
      pts.push([FAN[0] + Math.cos(t) * r, FAN[1] + Math.sin(t) * r]);
    }
    paths.push(k.onTop(pts, SHROUD_TOP - 0.5, P));
  }
  return paths.join("");
};

function fanHub() {
  return S(k.cylinder(FAN[0], FAN[1], 10, SHROUD_TOP - 2, 3, P, 40, 0.5), { tone: "mid" })
    + L(k.ring(FAN[0], FAN[1], 6, SHROUD_TOP + 1, P, 32), { tone: "faint" })
    + T(FAN[0], FAN[1] + 1.2, SHROUD_TOP + 1, "A10G", { size: 3.2, tone: "lo", anchor: "middle" });
}

// ------------------------------------------------------------------ components on the exposed board
function memoryChips() {
  const plans = [];
  for (const x of [14, 28, 42, 56]) plans.push({ x: x - 5.5, y: -42, w: 11, d: 12, r: 0.6 });
  for (const x of [14, 28, 42, 56]) plans.push({ x: x - 5.5, y: 22, w: 11, d: 12, r: 0.6 });
  for (const y of [-20, -4]) plans.push({ x: -2, y: y - 5, w: 11, d: 12, r: 0.6 });
  for (const y of [-20, -4]) plans.push({ x: 71, y: y - 5, w: 11, d: 12, r: 0.6 });
  return plans.map((plan) => ({
    depth: depth(plan.x + plan.w / 2, plan.y + plan.d / 2),
    svg: S(k.slabOf(plan, PCB_TOP, 1.8, P, 2, 0.2), { tone: "mid" })
      + L(k.planOutline(k.insetPlan(plan, 1.4), PCB_TOP + 1.8, P, 2), { tone: "faint" })
      + D([at([plan.x + 2, plan.y + 2, PCB_TOP + 1.8])], { size: 0.4, tone: "lo" }),
  }));
}

function gpuChip() {
  const [cx, cy] = DIE_C;
  const sub = { x: cx - 18, y: cy - 18, w: 36, d: 36, r: 1 };
  const die = { x: cx - 11, y: cy - 11, w: 22, d: 22, r: 1 };
  let svg = S(k.slabOf(sub, PCB_TOP, 1.4, P, 2, 0.2), { tone: "mid" });
  // decoupling capacitors round the die
  const caps = [];
  for (let i = -3; i <= 3; i++) caps.push(at([cx + i * 3.6, cy - 14.5, PCB_TOP + 1.4]), at([cx + i * 3.6, cy + 14.5, PCB_TOP + 1.4]));
  svg += D(caps, { size: 0.45, tone: "lo" });
  svg += `<g data-part="die">${S(k.slabOf(die, PCB_TOP + 1.4, 2.2, P, 2, 0.4), { tone: "hi" })}</g>`;
  svg += T(cx, cy + 1.4, PCB_TOP + 3.6, "GA102", { size: 3.6, tone: "lo", anchor: "middle" });
  svg += T(cx, cy + 5.6, PCB_TOP + 3.6, "compute", { size: 2.4, tone: "lo", anchor: "middle" });
  return { depth: depth(cx, cy), svg };
}

function vrm() {
  const parts = [];
  for (const y of [-38, -26, -14, -2, 10, 22]) {
    const choke = { x: 90, y: y - 4, w: 9, d: 9, r: 1 };
    parts.push({ depth: depth(94.5, y), svg: S(k.slabOf(choke, PCB_TOP, 5, P, 2, 0.4), { tone: "mid" }) + L(k.ring(94.5, y + 0.5, 2, PCB_TOP + 5, P, 16), { tone: "lo" }) });
    parts.push({ depth: depth(106, y), svg: S(k.cylinder(106, y + 0.5, 2.6, PCB_TOP, 6, P, 20, 0.3), { tone: "mid" }) + L(k.ring(106, y + 0.5, 1.2, PCB_TOP + 6, P, 12), { tone: "faint" }) });
  }
  // 8-pin power connector on the far edge
  const conn = { x: 92, y: -49, w: 22, d: 8, r: 0.8 };
  const holes = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) holes.push(at([conn.x + 3.5 + i * 5, conn.y + 2.2 + j * 3.6, PCB_TOP + 7]));
  parts.push({ depth: depth(103, -45), svg: S(k.slabOf(conn, PCB_TOP, 7, P, 2, 0.4), { tone: "mid" }) + D(holes, { size: 0.55, tone: "lo" }) });
  return parts;
}

// three context LEDs: one per model, the device plugin's replicas: 3
const LEDS = [[-6, 40], [2, 40], [10, 40]];
function leds() {
  return LEDS.map(([x, y], i) => ({
    depth: depth(x, y),
    svg: `<g data-led="${i}" data-model="${i}">${S(k.cylinder(x, y, 1.9, PCB_TOP, 1.4, P, 20), { tone: "mid" })}</g>`
      + T(x, y + 5.4, PCB_TOP, String(i + 1), { size: 2.8, tone: "mid", anchor: "middle" }),
  }));
}

// ------------------------------------------------------------------ PCIe bracket at the near end
function bracket() {
  const out = [];
  const plate = { x: BRACKET_X, y: -52, w: 3.5, d: 104, r: 0.6 };
  out.push(S(k.slabOf(plate, 0, BRACKET_TOP, P, 2), { tone: "mid" }));
  const face = BRACKET_X;
  const slots = [];
  for (let y = -40; y <= 40; y += 5) slots.push(k.segment([face, y, 10], [face, y, BRACKET_TOP - 8], P));
  out.push(L(slots.join(""), { tone: "lo", free: true }));
  out.push(D([at([face, -46, BRACKET_TOP - 4]), at([face, 46, BRACKET_TOP - 4]), at([face, -46, 5]), at([face, 46, 5])], { size: 0.5 }));
  // top tab, bent out over the slot, with its screw
  const tab = { x: BRACKET_X - 9, y: -52, w: 9, d: 10, r: 1 };
  out.push(S(k.slabOf(tab, BRACKET_TOP - 1.2, 1.2, P, 2), { tone: "mid", crease: "none" }));
  out.push(S(k.cylinder(BRACKET_X - 4.5, -47, 2.4, BRACKET_TOP, 1.6, P, 20), { tone: "mid" }));
  return out.join("");
}

// ------------------------------------------------------------------ the memory bar: 23,028 MiB to scale
const blockPlans = (() => {
  let x = BAR.x + 0.8;
  return MODELS.map((m) => { const w = m.mib * PER_MIB - 0.6; const plan = { x, y: BAR.y + 1.4, w, d: BAR.d - 2.8, r: Math.min(0.8, w / 3) }; x += w + 0.6; return plan; });
})();
const freeFrom = blockPlans[2].x + blockPlans[2].w + 0.6;

function memoryBar() {
  const out = [];
  out.push(S(k.slabOf(BAR, 0, BAR_Z, P, 3, 0.3), { tone: "mid" }));
  out.push(L(k.planOutline({ x: freeFrom, y: BAR.y + 1.4, w: BAR.x + BAR.w - 0.8 - freeFrom, d: BAR.d - 2.8, r: 0.8 }, BAR_Z, P, 2), { tone: "lo" }));
  for (const x of [BAR.x - 4, BAR.x + BAR.w]) {
    out.push(S(k.slabOf({ x, y: BAR.y - 1, w: 4, d: BAR.d + 2, r: 0.8 }, 0, BAR_Z + BLOCK_H + 1, P, 2, 0.3), { tone: "mid" }));
    out.push(D([at([x + 2, BAR.y + BAR.d / 2, BAR_Z + BLOCK_H + 1])], { size: 0.45 }));
  }
  // ruler: a tick every 1,000 MiB, a major every 5,000
  const ticks = k.topTicks(BAR.x, BAR.x + GPU_MIB * PER_MIB, 1000 * PER_MIB, 5, BAR.y - 4.5, 0, [1.6, 3.4], P);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  blockPlans.forEach((plan, i) => {
    out.push(`<g data-block="${i}" data-model="${i}">${S(k.slabOf(plan, BAR_Z, BLOCK_H, P, 2, 0.3), { tone: "hi" })}</g>`);
  });
  // engraved labels on the mat, with leaders to the small blocks
  const z = 0;
  const labelY = BAR.y + BAR.d + 7;
  const q = blockPlans[0];
  out.push(T(q.x + q.w / 2, labelY, z, `${MODELS[0].short} · ${fmt(MODELS[0].mib)} MiB`, { size: 4.8, tone: "hi", anchor: "middle" }));
  const e = blockPlans[1], r = blockPlans[2];
  out.push(L(k.lineOnTop([e.x + e.w / 2, BAR.y + BAR.d + 1], [e.x + e.w / 2, labelY + 7], z, P) + k.lineOnTop([r.x + r.w / 2, BAR.y + BAR.d + 1], [r.x + r.w / 2, labelY - 2.5], z, P), { tone: "mid" }));
  out.push(D([at([e.x + e.w / 2, labelY + 7, z]), at([r.x + r.w / 2, labelY - 2.5, z])], { size: 0.5, tone: "mid" }));
  out.push(T(r.x + r.w / 2 + 2, labelY, z, `${MODELS[2].name} · ${fmt(MODELS[2].mib)} MiB`, { size: 4.2, tone: "hi" }));
  out.push(T(e.x + e.w / 2 + 2, labelY + 8.4, z, `${MODELS[1].name} · ${fmt(MODELS[1].mib)} MiB`, { size: 4.2, tone: "hi" }));
  out.push(T((freeFrom + BAR.x + BAR.w) / 2, BAR.y + BAR.d / 2 + 1.3, BAR_Z, `free · ${fmt(FREE)} MiB`, { size: 3.6, tone: "mid", anchor: "middle" }));
  out.push(T(BAR.x, BAR.y - 10, z, `GPU MEMORY · ${fmt(GPU_MIB)} MiB`, { size: 3.4, tone: "mid" }));
  return out.join("");
}

// ------------------------------------------------------------------ assemble
const parts = [...memoryChips(), gpuChip(), ...vrm(), ...leds()].sort((a, b) => a.depth - b.depth).map((p) => p.svg);

const svgBody = [
  mat(),
  board(),
  bracket(),
  shroud(),
  `<path data-part="blades" class="iso-line" data-tone="mid" d="${bladesAt(0)}"/>`,
  fanHub(),
  ...parts,
  memoryBar(),
];

const LABEL = `An NVIDIA A10G graphics card on a bench mat, its fan shroud cut back to show the GPU chip and its twelve memory chips. The GPU chip runs one model at a time and takes that model's colour: Qwen2.5-3B, bge-small, then the bge-reranker, in turn. In front, a bar ruled to ${fmt(GPU_MIB)} MiB shows each model's fixed share of memory to scale: ${MODELS.map((m) => `${m.name} ${fmt(m.mib)} MiB`).join(", ")}, with ${fmt(FREE)} MiB free.`;

const svg = k.figureSvg({ width: WIDTH, height: HEIGHT, label: LABEL, body: svgBody });

// model colours (colour is the subject here: which model is which)
const COLOURS = theme === "light"
  ? [["#5b7cfa", "#4a68d8", "#3f5bc2"], ["#2fa36b", "#278a5a", "#20744c"], ["#e09a2b", "#c48424", "#a66f1e"]]
  : [["#7d97ff", "#5c78e0", "#4c66c4"], ["#4cc38a", "#36a071", "#2b875f"], ["#f0b04a", "#cf9535", "#b17e2b"]];
const MODEL_CSS = COLOURS.map(([top, s1, s2], i) => `
[data-model="${i}"] .iso-top{fill:${top}}
[data-model="${i}"] .iso-shade[data-shade="0"],[data-model="${i}"] .iso-shade[data-shade="1"]{fill:${s1}}
[data-model="${i}"] .iso-shade[data-shade="2"],[data-model="${i}"] .iso-shade[data-shade="3"],[data-model="${i}"] .iso-fill{fill:${s2}}
.gts-swatch[data-model="${i}"]{background:${top}}`).join("") + `
[data-model][data-off]{opacity:.45;transition:opacity .25s}
[data-model]{transition:opacity .25s}
[data-led][data-off]{opacity:.18}
.gts-keys{display:flex;flex-wrap:wrap;gap:6px 18px;margin-bottom:8px}
.gts-key{display:inline-flex;align-items:center;gap:7px}
.gts-swatch{display:inline-block;width:11px;height:11px;border-radius:2px}`;

// ------------------------------------------------------------------ live
const live = `
const P = ${JSON.stringify(P)};
const MODELS = ${JSON.stringify(MODELS)};
const FAN = ${JSON.stringify(FAN)}, FAN_R = ${FAN_R}, SHROUD_TOP = ${SHROUD_TOP}, BLADES = ${BLADES};
const DWELL = ${DWELL}, SWITCH = ${SWITCH};
const stage = document.querySelector(".iso-stage");
const svg = stage.querySelector("svg");
const die = svg.querySelector('[data-part="die"]');
const blades = svg.querySelector('[data-part="blades"]');
const blocks = MODELS.map((_, i) => svg.querySelector('[data-block="' + i + '"]'));
const ledEls = MODELS.map((_, i) => svg.querySelector('[data-led="' + i + '"]'));
const readout = document.querySelector("[data-readout]");
const still = matchMedia("(prefers-reduced-motion: reduce)");
const bladesAt = ${bladesAt.toString().replaceAll("k.", "")};
let slot = 0, shown = -2, phase = 0, spin = 0, fanRate = 0;
let frame = 0, last = 0, touring = true, visible = false, idleTimer = 0;
function show(active) {
  if (active === shown) return;
  shown = active;
  if (active < 0) die.removeAttribute("data-model"); else die.setAttribute("data-model", String(active));
  MODELS.forEach((_, i) => {
    const off = active >= 0 && i !== active;
    blocks[i].toggleAttribute("data-off", off);
    ledEls[i].toggleAttribute("data-off", i !== active);
  });
  const text = active < 0 ? "context switch → " + MODELS[slot].name : "slice " + (active + 1) + "/3 · " + MODELS[active].name + " computing · holds " + MODELS[active].mib.toLocaleString("en-US") + " MiB";
  readout.textContent = text;
  stage.setAttribute("aria-valuenow", String(slot + 1));
  stage.setAttribute("aria-valuetext", text);
}
function tick(now) {
  const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
  last = now;
  if (touring) {
    phase += dt;
    if (phase >= DWELL + SWITCH) { phase -= DWELL + SWITCH; slot = (slot + 1) % 3; }
  } else phase = Math.min(phase + dt, DWELL + SWITCH);
  const switching = touring && phase < SWITCH;
  show(switching ? -1 : slot);
  const want = still.matches ? 0 : 7;
  fanRate += (want - fanRate) * (1 - Math.exp(-dt / 0.6));
  spin += fanRate * dt;
  blades.setAttribute("d", bladesAt(spin));
  frame = visible && (touring || fanRate > 0.01) ? requestAnimationFrame(tick) : 0;
}
const run = () => { if (!frame && visible) { last = 0; frame = requestAnimationFrame(tick); } };
const steer = (index) => {
  touring = false; slot = index; phase = SWITCH; show(index);
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { touring = true; phase = SWITCH; run(); }, 4000);
  run();
};
new IntersectionObserver((entries) => { visible = entries[entries.length - 1].isIntersecting; if (visible) run(); }, { rootMargin: "120px 0px" }).observe(stage);
stage.addEventListener("pointermove", (event) => {
  const box = svg.getBoundingClientRect();
  const index = Math.min(2, Math.floor(Math.max(0, (event.clientX - box.left) / box.width) * 3));
  if (touring || index !== slot) steer(index);
});
stage.addEventListener("keydown", (event) => {
  let to = null;
  if (event.key === "ArrowRight" || event.key === "ArrowUp") to = (slot + 1) % 3;
  if (event.key === "ArrowLeft" || event.key === "ArrowDown") to = (slot + 2) % 3;
  if (event.key === "Home") to = 0;
  if (event.key === "End") to = 2;
  if (to === null) return;
  event.preventDefault();
  steer(to);
});
show(0);
`;

let body = k.plateHtml({
  fig: "Fig 1",
  title: "One GPU, three models",
  hint: "Hover to pick a model",
  readout: `slice 1/3 · ${MODELS[0].name} computing · holds ${fmt(MODELS[0].mib)} MiB`,
  caption: `Time-slicing shares the GPU's compute, not its memory. The GPU chip runs one model at a time and switches to the next (slowed down here; real slices are milliseconds). Each model keeps its own fixed share of memory the whole time: ${fmt(USED)} of ${fmt(GPU_MIB)} MiB used, ${fmt(FREE)} MiB free.`,
  body: `<div class="iso-stage" tabindex="0" role="slider" aria-label="GPU time-slicing: arrow keys switch the model the GPU is running" aria-valuemin="1" aria-valuemax="3" aria-valuenow="1">${svg}</div>`,
});
const keys = `<span class="gts-keys">${MODELS.map((m, i) => `<span class="gts-key"><span class="gts-swatch" data-model="${i}"></span>${m.short}</span>`).join("")}</span>`;
body = body.replace('<span class="iso-caption">', `${keys}<span class="iso-caption">`);
body = `<style>${MODEL_CSS}</style>` + body;

const name = theme === "light" ? "gpu-time-slicing-light" : "gpu-time-slicing";
writeFileSync(join(HERE, `${name}.html`), k.pageHtml({ title: "GPU time-slicing", theme, body, script: kitScript() + live }));
writeFileSync(join(HERE, `${name}.svg`), k.figureSvg({ width: WIDTH, height: HEIGHT, label: LABEL, body: [`<style>${MODEL_CSS}</style>`, ...svgBody], standalone: theme }));
console.log("wrote", `${name}.html`, `${name}.svg`, `used ${USED} MiB, free ${FREE} MiB`);
