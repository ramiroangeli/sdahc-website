// Neural field behind the Home (see src/components/ParticleField.astro).
// One canvas 2D loop, one set of small luminous nodes joined by thin organic connections. The same nodes change distribution with the scroll
// (a network with depth, then connected groups and flows, then a more organised structure, then a quiet drift) and react to the pointer with a
// drift of the whole field plus a soft local deformation that springs back; the connections follow the nodes. Short light pulses travel along
// some connections and briefly light the node they reach. Touch devices get the scroll behaviour only.
// Connections are chosen once when the field is built (a spatial grid, at most 4 per node) and only their visibility changes per frame, so nothing
// compares every node with every other one. Handlers store numbers; all the work is in one requestAnimationFrame loop that stops when the tab is
// hidden, the field is invisible or paused.
// same seeded generator as neuron-net.ts (copied, not imported, so the Home does not download the neuron geometry chunk for one line)
const mulberry = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** Small explicit palette, all from the brand tokens: SDAHC blue dominates, sky blue and a cool white for activity. No teal, no cyan-green. */
export interface FieldColors { blue: string; sky: string; ice: string; white: string; navy: string }
export interface FieldOptions { desktop?: number; mobile?: number; animate: boolean; touch: boolean }

const TAU = Math.PI * 2;
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (t: number) => { t = clamp(t); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
// the minified CSS may serve #fff for #FFFFFF, so short hex is expanded
const rgb = (hex: string) => { let h = hex.replace('#', '').trim(); if (h.length === 3) h = h.replace(/./g, (c) => c + c); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) || 0); };
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(lerp(v, b[i], t)));

/** A node: a small bright core inside a soft halo. No shaded surface, so it reads as a point of light and not as a bead. */
function nodeSprite(color: number[]) {
  const S = 64, R = S / 2, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!;
  const halo = g.createRadialGradient(R, R, 0, R, R, R);
  halo.addColorStop(0, `rgba(${color},0.55)`); halo.addColorStop(0.16, `rgba(${color},0.3)`); halo.addColorStop(0.5, `rgba(${color},0.08)`); halo.addColorStop(1, `rgba(${color},0)`);
  g.fillStyle = halo; g.fillRect(0, 0, S, S);
  const core = mix(color, [255, 255, 255], 0.65), cr = R * 0.2, cg = g.createRadialGradient(R, R, 0, R, R, cr);
  cg.addColorStop(0, `rgba(${core},1)`); cg.addColorStop(0.55, `rgba(${core},0.9)`); cg.addColorStop(1, `rgba(${core},0)`);
  g.fillStyle = cg; g.fillRect(0, 0, S, S);
  return c;
}

/** Scroll keyframes (page y -> morph state s, 0 network, 1 flows, 2 structure, 3 quiet; and intensity a). Built from the page's sections. */
export interface Anchors { y: number[]; s: number[]; a: number[]; light: [number, number, number][]; heroEnd: number }

export function createParticleField(canvas: HTMLCanvasElement, colors: FieldColors, opts: FieldOptions) {
  const { animate, touch } = opts;
  const rand = mulberry(20261205);
  const ctx = canvas.getContext('2d', { alpha: true })!;
  const blue = rgb(colors.blue), sky = rgb(colors.sky), ice = rgb(colors.ice), cool = mix(rgb(colors.white), sky, 0.14);
  // blue 55%, sky 27%, ice 9%, cool white 9%
  const palette = [blue, blue, blue, blue, blue, blue, sky, sky, sky, ice, cool].map(nodeSprite);
  const SKY = 6;   // palette slot used for the flash of an arriving pulse
  const edgeRGB = blue.join(','), pulseRGB = sky.join(','), headRGB = cool.join(',');

  // ---- node data (flat typed arrays) ------------------------------------------------------------------------------------------------------------
  let N = 0, E = 0;
  let ox0!: Float32Array, oy0!: Float32Array, au!: Float32Array, ao!: Float32Array, rg!: Float32Array, rr!: Float32Array, bl!: Int8Array, arc!: Uint8Array, ri!: Uint8Array, hubF!: Uint8Array;
  let z!: Float32Array, ax!: Float32Array, ay!: Float32Array, bu!: Float32Array, bd!: Float32Array, lx!: Float32Array, ly!: Float32Array, kind!: Uint8Array, band!: Uint8Array, cl!: Uint8Array;
  let ph!: Float32Array, ph2!: Float32Array, sz!: Float32Array, al!: Float32Array, ox!: Float32Array, oy!: Float32Array, vx!: Float32Array, vy!: Float32Array;
  let X!: Float32Array, Y!: Float32Array, NR!: Float32Array, NA!: Float32Array, flash!: Float32Array;     // per frame: position, radius, alpha, arrival flash
  let ei!: Uint16Array, ej!: Uint16Array, em!: Uint8Array, eb!: Float32Array, el!: Float32Array, ew!: Float32Array;   // edges: ends, state mask, bend, longest length, visibility
  let adjS!: Uint16Array, adjL!: Uint16Array;                                                              // edges of each node (CSR)
  const BANDS = 4, CLUSTERS = 6, MAX_DEG = 5;
  // groups sit in the margins and under the content (the map and the figures are opaque), so the structure stays readable
  const clusterAt = [[0.07, 0.3], [0.93, 0.3], [0.07, 0.74], [0.93, 0.72], [0.36, 0.93], [0.64, 0.93]];
  const hubLinks = [[0, 2], [1, 3], [2, 4], [3, 5], [4, 5]];                               // clusters talk to their neighbours
  const clusterJit = clusterAt.map(() => [(rand() - 0.5) * 0.05, (rand() - 0.5) * 0.06]);
  const hubOf = new Int32Array(CLUSTERS);

  let w = 1, h = 1, dpr = 1, scale = 1, quality = 1, active = 1, wasMobile = false, builtArea = 1;
  // per-frame inputs of the layout: depth travel and time (zero when the connections are chosen)
  let parV = 0, ttV = 0;

  // slow, bounded, per-group motion (computed once per frame, not per node): groups open and close, drift, sway and rotate, so every composition keeps evolving
  const NB = 7, gX = new Float32Array(NB), gY = new Float32Array(NB), gS = new Float32Array(NB), cR = new Float32Array(CLUSTERS), cS = new Float32Array(CLUSTERS), cK = new Float32Array(CLUSTERS), cC = new Float32Array(CLUSTERS);
  let blobs: { x: number; y: number }[] = [];
  const groupsAt = (t: number) => {
    for (let k = 0; k < NB; k++) { gX[k] = blobs[k].x + 0.05 * Math.sin(t * 0.13 + k * 1.7); gY[k] = blobs[k].y + 0.055 * Math.cos(t * 0.1 + k * 2.3); gS[k] = 1 + 0.2 * Math.sin(t * 0.09 + k); }
    for (let k = 0; k < CLUSTERS; k++) { const r = 0.5 * Math.sin(t * 0.11 + k * 1.3); cR[k] = r; cS[k] = 1 + 0.2 * Math.sin(t * 0.09 + k * 0.8); cK[k] = Math.cos(r); cC[k] = Math.sin(r); }
  };

  /** Position target of node i for a state (px), plus depth, size and alpha factors.
   *  0 network with depth, 1 flows, 2 connected groups, 3 wide arcs around the content, 4 a connected ring composition around the call to action. */
  const put = (i: number, state: number, o: Float64Array) => {
    const zi = z[i]; let x: number, y: number, zs = zi, ss = 1, as = 1;
    if (state === 0) {
      const k = bl[i];
      if (k >= 0) { x = (gX[k] + ox0[i] * gS[k]) * w; y = (gY[k] + oy0[i] * gS[k]) * h - parV * 0.34 * h * (0.15 + zi); }
      else { x = (ax[i] + 0.03 * Math.sin(ttV * 0.07 + ph[i])) * w; y = (ay[i] + 0.03 * Math.cos(ttV * 0.06 + ph2[i])) * h - parV * 0.34 * h * (0.15 + zi); }
    } else if (state === 1) {
      const b = band[i], u = ((bu[i] + ttV * 0.012 * (0.75 + 0.16 * b)) % 1.18 + 1.18) % 1.18 - 0.09;   // one speed per band: neighbours stay neighbours
      const bc = 0.17 + b * 0.22 * (1 + 0.1 * Math.sin(ttV * 0.1 + b)) + (u - 0.5) * -0.2 + Math.sin(u * 5.2 + b * 1.7 + ttV * 0.25) * (0.045 + 0.025 * Math.sin(ttV * 0.11 + b)) + 0.03 * Math.sin(ttV * 0.07 + b * 2);
      x = u * w; y = (bc + bd[i]) * h; zs = 0.25 + zi * 0.6; ss = 0.9;
    } else if (state === 2) {
      const k = cl[i], c = clusterAt[k], j = clusterJit[k], gap = 17 * scale * (0.75 + 0.5 * Math.min(1, h / 700)) * cS[k];
      x = (c[0] + j[0] + 0.02 * Math.sin(ttV * 0.08 + k)) * w + (lx[i] * cK[k] - ly[i] * cC[k]) * gap; y = (c[1] + j[1] + 0.02 * Math.cos(ttV * 0.07 + k)) * h + (lx[i] * cC[k] + ly[i] * cK[k]) * gap; zs = 0.5 + (zi - 0.5) * 0.45; ss = 0.85; as = 0.95;
    } else if (state === 3) {
      const b = arc[i], u = ((au[i] + ttV * 0.006 * (b % 2 ? -1 : 1)) % 1 + 1) % 1, sw = 1 + 0.25 * Math.sin(ttV * 0.1 + b * 1.9), o2 = ao[i] * (1 + 0.3 * Math.sin(ttV * 0.12 + b));
      if (b === 0) { x = 0.05 + 0.08 * sw * Math.sin(Math.PI * u) + o2; y = -0.05 + u * 1.12; }
      else if (b === 1) { x = 0.95 - 0.08 * sw * Math.sin(Math.PI * u) - o2; y = -0.05 + u * 1.12; }
      else if (b === 2) { x = -0.05 + u * 1.1; y = 0.97 - 0.07 * sw * Math.sin(Math.PI * u) + o2; }
      else if (b === 3) { x = -0.05 + u * 1.1; y = 0.05 + 0.06 * sw * Math.sin(Math.PI * u) - o2; }
      else { x = -0.05 + u * 1.1; y = 0.92 - 0.8 * Math.pow(Math.sin(Math.PI * u * 0.5 + 0.05), 1.6) * sw + o2 * 1.5; }                // a long diagonal arc across the section
      x *= w; y *= h; zs = 0.45 + zi * 0.45; ss = 0.9; as = 0.95;
    } else {
      const outer = ri[i] === 0, th = rg[i] + (outer ? 0.32 : -0.38) * Math.sin(ttV * (outer ? 0.08 : 0.09) + 1), bre = 1 + 0.06 * Math.sin(ttV * 0.07 + (outer ? 0 : 2));
      const rx = (outer ? 0.47 : 0.3) * bre + rr[i], ry = (outer ? 0.5 : 0.32) * bre + rr[i] * 1.2;
      x = (0.5 + rx * Math.cos(th)) * w; y = (0.5 + ry * Math.sin(th)) * h; zs = 0.45 + zi * 0.45; ss = 0.9; as = 0.95;
    }
    o[0] = x; o[1] = y; o[2] = zs; o[3] = ss; o[4] = as;
  };

  const build = () => {
    const mobile = w < 700; N = mobile ? (opts.mobile ?? 120) : (opts.desktop ?? 340);
    const f = () => new Float32Array(N);
    [z, ax, ay, bu, bd, lx, ly, ph, ph2, sz, al, ox, oy, vx, vy, X, Y, NR, NA, flash, ox0, oy0, au, ao, rg, rr] = [f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f()];
    kind = new Uint8Array(N); band = new Uint8Array(N); cl = new Uint8Array(N); bl = new Int8Array(N); arc = new Uint8Array(N); ri = new Uint8Array(N); hubF = new Uint8Array(N);
    // zones of different density with empty spaces between them: most nodes gather around a few random centres, the rest are scattered
    blobs = Array.from({ length: NB }, () => ({ x: 0.08 + rand() * 0.84, y: 0.05 + rand() * 1.1 }));
    const bs = blobs.map(() => ({ sx: 0.06 + rand() * 0.1, sy: 0.07 + rand() * 0.12 }));
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(TAU * rand());
    const perCluster = new Array(CLUSTERS).fill(0), perArc = new Array(5).fill(0), perRing = [0, 0];
    for (let i = 0; i < N; i++) {
      const d = Math.pow(rand(), 1.3); z[i] = d;                                                          // mostly far, a few near
      if (rand() < 0.7) { const k = Math.floor(rand() * NB); bl[i] = k; ox0[i] = gauss() * bs[k].sx; oy0[i] = gauss() * bs[k].sy; ax[i] = blobs[k].x + ox0[i]; ay[i] = blobs[k].y + oy0[i]; }
      else { bl[i] = -1; ax[i] = -0.08 + rand() * 1.16; ay[i] = -0.08 + rand() * 1.38; }
      band[i] = Math.floor(rand() * BANDS); bu[i] = rand(); bd[i] = (rand() - 0.5) * (rand() < 0.75 ? 0.034 : 0.18);   // flows: a thin core with some strays
      kind[i] = Math.floor(rand() * palette.length);
      const k = i % CLUSTERS; cl[i] = k; const n = perCluster[k]++, ang = n * 2.39996 + (rand() - 0.5) * 0.7, rad = Math.sqrt(n + 0.6) * (0.8 + rand() * 0.4);
      lx[i] = Math.cos(ang) * rad; ly[i] = Math.sin(ang) * rad; if (n === 0) hubOf[k] = i;                // a loose spiral, not a grid; the first node of each group is its hub
      const a5 = i % 5; arc[i] = a5; au[i] = (perArc[a5]++ + rand() * 0.8) / Math.max(1, N / 5); ao[i] = (rand() < 0.7 ? (rand() - 0.5) * 0.014 : (rand() - 0.5) * 0.13);   // arcs: a thin body with side branches
      const r2 = rand() < 0.58 ? 0 : 1; ri[i] = r2; rg[i] = (perRing[r2]++ + rand() * 0.7) / (N * (r2 === 0 ? 0.58 : 0.42)) * TAU; rr[i] = rand() < 0.62 ? (rand() - 0.5) * 0.022 : (rand() - 0.5) * 0.16;
      ph[i] = rand() * TAU; ph2[i] = rand() * TAU;
      const hub = rand() < 0.09 || n === 0; hubF[i] = hub ? 1 : 0;                                         // a few main nodes, slightly larger
      sz[i] = hub ? lerp(3.8, 5.8, rand()) : lerp(1.1, 2.6, Math.pow(rand(), 1.6)); al[i] = lerp(0.5, 1, d) * (hub ? 1 : 0.92);
    }
    buildEdges();
  };

  /** Connections: for every state each node is joined to its nearest neighbours (spatial grid, longest length and degree limited), plus a few long
   *  links between main nodes. An edge that serves several states keeps all of them in its mask. Each state's edges fade in as the scroll reaches
   *  that state, so the network reorganises without any connection being created or removed at run time. */
  const buildEdges = () => {
    const pos = new Float64Array(5), px = new Float32Array(N), py = new Float32Array(N), deg = new Uint8Array(N);
    const keys = new Map<number, number>(); const I: number[] = [], J: number[] = [], M: number[] = [], L: number[] = [], B: number[] = [];
    parV = 0; ttV = 0; groupsAt(0);
    const mobile = w < 700, base = 130 * scale * (mobile ? 1.5 : 1);
    const add = (a: number, b: number, state: number, len: number, maxDeg: number) => {
      const i = Math.min(a, b), j = Math.max(a, b), key = i * N + j, hit = keys.get(key);
      if (hit !== undefined) { M[hit] |= 1 << state; L[hit] = Math.max(L[hit], len); return; }
      if (deg[i] >= maxDeg || deg[j] >= maxDeg) return;
      deg[i]++; deg[j]++; keys.set(key, I.length); I.push(i); J.push(j); M.push(1 << state); L.push(len); B.push((rand() - 0.5) * 0.36);
    };
    /** nearest neighbours through a grid (no all-pairs comparison); `ok` restricts who may be joined */
    const link = (state: number, K: number, maxLen: number, ok: (i: number, j: number) => boolean, only?: (i: number) => boolean, maxDeg = MAX_DEG) => {
      const cell = maxLen, cols = Math.ceil((w + 2 * cell) / cell) + 1, grid = new Map<number, number[]>();
      const cellOf = (x: number, y: number) => Math.floor((x + cell) / cell) + Math.floor((y + cell) / cell) * cols;
      for (let i = 0; i < N; i++) { if (only && !only(i)) continue; const k = cellOf(px[i], py[i]); (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); }
      for (let i = 0; i < N; i++) {
        if (only && !only(i)) continue;
        const c0 = cellOf(px[i], py[i]), near: [number, number][] = [];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const cand = grid.get(c0 + dx + dy * cols); if (!cand) continue;
          for (const j of cand) { if (j === i || !ok(i, j)) continue; const d = Math.hypot(px[j] - px[i], py[j] - py[i]); if (d < maxLen) near.push([d, j]); }
        }
        near.sort((p, q) => p[0] - q[0]);
        for (let k = 0; k < Math.min(K, near.length); k++) add(i, near[k][1], state, maxLen, maxDeg);
      }
    };
    for (const [a, b] of hubLinks) add(hubOf[a], hubOf[b], 2, base * 6, MAX_DEG + 2);                          // groups connected to each other (first, so their degree is never used up)
    const Kl = mobile ? 2 : 3;
    for (let state = 0; state < 5; state++) {
      for (let i = 0; i < N; i++) { put(i, state, pos); px[i] = pos[0]; py[i] = pos[1]; }
      const same = state === 1 ? (i: number, j: number) => band[i] === band[j] : state === 2 ? (i: number, j: number) => cl[i] === cl[j] : state === 3 ? (i: number, j: number) => arc[i] === arc[j] : state === 4 ? (i: number, j: number) => ri[i] === ri[j] : () => true;
      const len = state === 1 ? base * 1.5 : state === 2 ? base * 0.9 : state === 4 ? base * 1.1 : base;
      link(state, state === 1 ? 2 : state >= 3 ? Kl + 1 : Kl, len, same);
      if (state === 4) link(4, 2, base * 1.6, (i, j) => ri[i] !== ri[j], (i) => ri[i] === 1);                // spokes between the two rings
      // a few long links between main nodes: the groups talk to each other
      link(state, mobile ? 1 : 2, base * 3.4, (i, j) => hubF[j] === 1, (i) => hubF[i] === 1, MAX_DEG + 2);
    }
    E = I.length; ei = Uint16Array.from(I); ej = Uint16Array.from(J); em = Uint8Array.from(M); eb = Float32Array.from(B); el = Float32Array.from(L); ew = new Float32Array(E);
    const cnt = new Uint16Array(N + 1); for (let e = 0; e < E; e++) { cnt[ei[e] + 1]++; cnt[ej[e] + 1]++; } for (let i = 0; i < N; i++) cnt[i + 1] += cnt[i];
    adjS = Uint16Array.from(cnt); adjL = new Uint16Array(E * 2); const fill = Uint16Array.from(cnt);
    for (let e = 0; e < E; e++) { adjL[fill[ei[e]]++] = e; adjL[fill[ej[e]]++] = e; }
    np = 0;
  };

  // ---- pulses: a short light that travels along a connection, then lights the node it reaches ------------------------------------------------------
  const MAXP = 7; let np = 0, nextSpawn = 1.2, lastMouseFire = -9;
  const pe = new Int16Array(MAXP), pt = new Float32Array(MAXP), pdir = new Int8Array(MAXP), phop = new Uint8Array(MAXP);
  const maxPulses = () => (w < 700 ? 3 : 6);
  const startPulse = (node: number, hops: number, avoid: number) => {
    if (np >= maxPulses()) return false;
    let pick = -1, seen = 0;
    for (let k = adjS[node]; k < adjS[node + 1]; k++) { const e = adjL[k]; if (e === avoid || ew[e] < 0.12) continue; if (rand() * ++seen < 1) pick = e; }   // uniform among the visible ones
    if (pick < 0) return false;
    pe[np] = pick; pt[np] = 0; pdir[np] = ei[pick] === node ? 1 : -1; phop[np] = hops; np++; flash[node] = Math.max(flash[node], 0.55); return true;
  };
  const nearestNode = (x: number, y: number, count: number) => { let bi = -1, bd2 = 140 * 140 * scale * scale; for (let i = 0; i < count; i++) { if (NA[i] < 0.15) continue; const d = (X[i] - x) ** 2 + (Y[i] - y) ** 2; if (d < bd2) { bd2 = d; bi = i; } } return bi; };
  const stepPulses = (dt: number, count: number) => {
    const speed = 150 * scale;
    for (let p = np - 1; p >= 0; p--) {
      const e = pe[p], i = ei[e], j = ej[e], a = pdir[p] > 0 ? i : j, b = pdir[p] > 0 ? j : i;
      if (ew[e] < 0.04 || NA[i] === 0 || NA[j] === 0) { pe[p] = pe[np - 1]; pt[p] = pt[np - 1]; pdir[p] = pdir[np - 1]; phop[p] = phop[np - 1]; np--; continue; }   // the connection faded out
      pt[p] += (speed * dt) / Math.max(20, Math.hypot(X[b] - X[a], Y[b] - Y[a]));
      if (pt[p] >= 1) {
        const hops = phop[p]; pe[p] = pe[np - 1]; pt[p] = pt[np - 1]; pdir[p] = pdir[np - 1]; phop[p] = phop[np - 1]; np--;
        flash[b] = 1;                                                                                    // the node it reaches lights up briefly
        if (hops < 3 && rand() < 0.55) startPulse(b, hops + 1, e);                                      // and the signal may go on through another connection
      }
    }
    if (clock >= nextSpawn && np < maxPulses()) {
      nextSpawn = clock + 0.6 + rand() * 0.9;
      for (let t = 0; t < 8; t++) { const i = Math.floor(rand() * count); if (NA[i] > 0.25 && startPulse(i, 0, -1)) break; }
    }
    if (strength > 0.4 && clock - lastMouseFire > 1.4) { lastMouseFire = clock; const i = nearestNode(sx, sy, count); if (i >= 0) startPulse(i, 0, -1); }
  };

  // ---- scroll and pointer state ---------------------------------------------------------------------------------------------------------------
  let anchors: Anchors | null = null, scrollTarget = 0, scrollShown = 0, vel = 0;
  let mx = -9999, my = -9999, sx = -9999, sy = -9999, strength = 0, mouseIn = false, lastMove = 0;
  let paused = false, hidden = false, running = false, raf = 0, last = 0, clock = 0, slow = 0, good = 0, stopped = false, drawn = false;

  const frameState = (y: number) => {
    // piecewise linear over the anchors, then smoothed between neighbours
    const A = anchors; if (!A) return { s: 0, a: 1 };
    let i = 0; while (i < A.y.length - 2 && y > A.y[i + 1]) i++;
    const t = smooth((y - A.y[i]) / Math.max(1, A.y[i + 1] - A.y[i]));
    return { s: lerp(A.s[i], A.s[i + 1], t), a: lerp(A.a[i], A.a[i + 1], t) };
  };

  const hold = () => !animate || paused;
  const A0 = new Float64Array(5), A1 = new Float64Array(5), wS = new Float32Array(5);   // scratch: nothing is allocated per node or per frame
  const bezier = (x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, t: number, o: number[]) => { const u = 1 - t; o[0] = u * u * x0 + 2 * u * t * cx + t * t * x1; o[1] = u * u * y0 + 2 * u * t * cy + t * t * y1; };
  const pt0: number[] = [0, 0], pt1: number[] = [0, 0];
  // ---- one frame --------------------------------------------------------------------------------------------------------------------------------
  const draw = (dt: number) => {
    if (N === 0) return;                                                                       // not built yet (the first resize builds it)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const { s, a } = frameState(scrollShown + h * 0.5);
    active = a;
    if (a < 0.01) return;
    const heroP = anchors ? clamp(scrollShown / Math.max(1, anchors.heroEnd)) : 0;            // 0 to 1 across the sticky hero
    parV = (1 - smooth(s)) * heroP;                                                            // depth travel while the hero is read
    const gx = strength * ((sx / w) - 0.5), gy = strength * ((sy / h) - 0.5);                  // whole-field drift towards the pointer side
    const R = 250 * scale, push = 78 * scale, count = Math.floor(N * quality); ttV = animate ? clock : 0; const tt = ttV; groupsAt(tt);
    const sF = Math.floor(s), sT = smooth(s - sF), kick = clamp(vel * 0.018, -46, 46);
    const dimK = anchors ? smooth((heroP - 0.4) / 0.45) * (1 - smooth((scrollShown - anchors.heroEnd) / (h * 0.6))) : 0;   // keep the brand statement legible
    for (let i = 0; i < count; i++) {
      const zi = z[i], sway = animate ? 7 * scale * (0.3 + zi) : 0;
      put(i, sF, A0); if (sF < 4 && sT > 0.001) put(i, sF + 1, A1); else A1.set(A0);
      let px = lerp(A0[0], A1[0], sT), py = lerp(A0[1], A1[1], sT); const zz = lerp(A0[2], A1[2], sT), sc = lerp(A0[3], A1[3], sT), aa = lerp(A0[4], A1[4], sT);
      px += Math.sin(tt * 0.31 + ph[i]) * sway; py += Math.cos(tt * 0.27 + ph2[i]) * sway;
      if (animate) { px -= gx * 54 * scale * (0.15 + zz); py -= gy * 40 * scale * (0.15 + zz); py -= kick * (zz - 0.35); }
      // local disturbance around the pointer, with a spring on each node for the inertia and the gradual recovery
      let tx = 0, ty = 0, swell = 0;
      if (animate && strength > 0.01) {
        const dx = px - sx, dy = py - sy, d = Math.hypot(dx, dy);
        if (d < R && d > 0.5) { const k = (1 - d / R); const kk = k * k * (3 - 2 * k) * strength; tx = (dx / d) * kk * push * (0.45 + zz); ty = (dy / d) * kk * push * (0.45 + zz); swell = kk; }
      }
      if (animate && dt > 0) { vx[i] += ((tx - ox[i]) * 55 - vx[i] * 7.5) * dt; vy[i] += ((ty - oy[i]) * 55 - vy[i] * 7.5) * dt; ox[i] += vx[i] * dt; oy[i] += vy[i] * dt; }
      const x = px + ox[i], y = py + oy[i], r = sz[i] * scale * sc * (0.7 + 0.6 * zz) * (1 + swell * 0.5);
      X[i] = x; Y[i] = y; NR[i] = r; NA[i] = 0;
      if (x < -r * 8 || x > w + r * 8 || y < -r * 8 || y > h + r * 8) continue;
      // a slow wave of light across the network
      const wave = 0.5 + 0.5 * Math.sin(tt * 0.45 + x * 0.0035 - y * 0.0028 + ph[i]);
      let alpha = al[i] * (0.4 + 0.6 * zz) * aa * a * (0.8 + 0.2 * wave) * (1 + swell * 0.4);
      if (dimK > 0) { const ex = (x - w / 2) / (w * 0.36), ey = (y - h / 2) / (h * 0.22), e = Math.sqrt(ex * ex + ey * ey); if (e < 1.5) alpha *= 1 - dimK * 0.7 * (1 - smooth((e - 0.6) / 0.9)); }
      NA[i] = alpha < 0.02 ? 0 : Math.min(1, alpha);
    }
    // connections: visibility = how much the current scroll state wants this edge x how short it is now x how visible its nodes are
    for (let k = 0; k < 5; k++) wS[k] = smooth(1 - Math.abs(s - k));
    for (let e = 0; e < E; e++) {
      const i = ei[e], j = ej[e]; let wt = 0; const m = em[e];
      if (i >= count || j >= count || NA[i] === 0 || NA[j] === 0) { ew[e] = 0; continue; }
      for (let k = 0; k < 5; k++) if ((m & (1 << k)) && wS[k] > wt) wt = wS[k];
      if (wt < 0.03) { ew[e] = 0; continue; }
      const d = Math.hypot(X[j] - X[i], Y[j] - Y[i]), L = el[e], fade = d < L * 0.6 ? 1 : d > L ? 0 : smooth((L - d) / (L * 0.4));
      ew[e] = wt * fade * Math.min(NA[i], NA[j]) * 0.78;
    }
    ctx.lineCap = 'round';
    let budget = w < 700 ? 230 : 640;                                                                    // explicit cap on lines per frame, strongest connections first
    for (let b = 3; b >= 0 && budget > 0; b--) {
      ctx.beginPath(); let any = false;
      for (let e = 0; e < E && budget > 0; e++) {
        const v = ew[e]; if (v < 0.025 || Math.min(3, Math.floor(v / 0.1)) !== b) continue;
        const i = ei[e], j = ej[e], dx = X[j] - X[i], dy = Y[j] - Y[i];
        ctx.moveTo(X[i], Y[i]); ctx.quadraticCurveTo((X[i] + X[j]) / 2 - dy * eb[e], (Y[i] + Y[j]) / 2 + dx * eb[e], X[j], Y[j]); any = true; budget--;
      }
      if (any) { ctx.strokeStyle = `rgba(${edgeRGB},${(0.24 + b * 0.12).toFixed(3)})`; ctx.lineWidth = 0.7 + b * 0.25; ctx.stroke(); }
    }
    // nodes
    for (let i = 0; i < count; i++) {
      const al_ = NA[i]; if (al_ === 0) continue;
      ctx.globalAlpha = al_; const m = NR[i] * 12; ctx.drawImage(palette[kind[i]], X[i] - m / 2, Y[i] - m / 2, m, m);
    }
    // pulses and arrival flashes: additive light, few at a time, slow decay (no rapid flashing)
    if (!hold() && quality > 0.35) { stepPulses(dt, count); }
    else { np = 0; }
    if (!hold()) {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < count; i++) { const f = flash[i]; if (f > 0.03 && NA[i] > 0) { ctx.globalAlpha = f * 0.8 * Math.min(1, NA[i] * 1.6); const m = Math.max(NR[i] * 12, 24) * (1.2 + 0.5 * f); ctx.drawImage(palette[SKY], X[i] - m / 2, Y[i] - m / 2, m, m); } flash[i] = f * Math.exp(-3.2 * dt); }
      ctx.lineWidth = 1.7; const tail = 46 * scale;
      for (let p = 0; p < np; p++) {
        const e = pe[p], i = ei[e], j = ej[e], dx = X[j] - X[i], dy = Y[j] - Y[i], cx = (X[i] + X[j]) / 2 - dy * eb[e], cy = (Y[i] + Y[j]) / 2 + dx * eb[e];
        const len = Math.max(20, Math.hypot(dx, dy)), t1 = pdir[p] > 0 ? pt[p] : 1 - pt[p], t0 = pdir[p] > 0 ? Math.max(0, pt[p] - tail / len) : Math.min(1, 1 - pt[p] + tail / len);
        bezier(X[i], Y[i], cx, cy, X[j], Y[j], t1, pt1); bezier(X[i], Y[i], cx, cy, X[j], Y[j], t0, pt0);
        const fade = Math.min(1, ew[e] * 4), g = ctx.createLinearGradient(pt1[0], pt1[1], pt0[0], pt0[1]);
        g.addColorStop(0, `rgba(${pulseRGB},${(0.85 * fade).toFixed(3)})`); g.addColorStop(1, `rgba(${pulseRGB},0)`);
        ctx.globalAlpha = 1; ctx.strokeStyle = g; ctx.beginPath(); ctx.moveTo(pt0[0], pt0[1]); ctx.lineTo((pt0[0] + pt1[0]) / 2 + 0.0, (pt0[1] + pt1[1]) / 2); ctx.lineTo(pt1[0], pt1[1]); ctx.stroke();
        ctx.fillStyle = `rgba(${headRGB},${(0.9 * fade).toFixed(3)})`; ctx.beginPath(); ctx.arc(pt1[0], pt1[1], 1.9 * Math.max(0.8, scale), 0, TAU); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    } else { flash.fill(0); }
    ctx.globalAlpha = 1;
    // the light section (paper) must stay clean: the field is only seen over the dark sections
    // (uses the real scroll, not the eased one: this edge belongs to the page)
    if (anchors) for (const [y0, y1, k] of anchors.light) { const t = y0 - scrollTarget, b = y1 - scrollTarget; if (b > 0 && t < h) { ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = `rgba(0,0,0,${k})`; ctx.fillRect(0, t, w, b - t); ctx.globalCompositeOperation = 'source-over'; } }
  };

  // ---- loop ---------------------------------------------------------------------------------------------------------------------------------
  const wanted = () => !stopped && !hidden && !document.hidden;
  const easing = () => Math.abs(scrollTarget - scrollShown) > 0.4;
  /** A frame is needed only when something can change: motion is on, or the scroll is still easing, or nothing has been drawn yet. */
  const needed = () => wanted() && (!drawn || easing() || (!hold() && active >= 0.01) || strength > 0.01);
  const tick = (now: number) => {
    if (!running) return;
    const raw = (now - last) / 1000;
    if (raw < 0.014) { raf = requestAnimationFrame(tick); return; }                                  // cap at ~60 fps
    const dt = Math.min(0.05, raw); last = now; if (!hold()) clock += dt;
    const prev = scrollShown; scrollShown += (scrollTarget - scrollShown) * (1 - Math.exp(-dt * 7)); vel = (scrollShown - prev) / dt;   // scroll inertia, both ways
    if (!easing()) { scrollShown = scrollTarget; vel = 0; }
    const mk = 1 - Math.exp(-dt * 6); sx += (mx - sx) * mk; sy += (my - sy) * mk;                    // pointer inertia
    const inside = mouseIn && !hold() && !touch && performance.now() - lastMove < 4000;
    strength += ((inside ? 1 : 0) - strength) * (1 - Math.exp(-dt * (inside ? 5 : 1.6)));              // eases in, recovers slowly
    if (strength < 0.005 && !inside) strength = 0;
    draw(hold() ? 0 : dt); drawn = true;
    // adaptive quality: sustained slow frames drop the particle count, then the render scale, then the field becomes a still frame
    // (a stall longer than 250 ms is the tab or the browser pausing, not the field being slow: ignored; a stable stretch gives quality back)
    if (raw > 0.25) { /* ignore */ } else { slow = raw > 0.026 ? slow + dt : Math.max(0, slow - dt * 0.5); good = raw > 0.026 ? 0 : good + dt; }
    if (good > 8 && quality < 1) { quality = Math.min(1, quality + 0.2); good = 0; }
    if (slow > 1.5) { slow = 0; good = 0; if (quality > 0.55) quality = 0.55; else if (dpr > 1) { dpr = 1; canvas.width = Math.round(w); canvas.height = Math.round(h); } else if (quality > 0.35) quality = 0.35; else { quality = 0.35; paused = true; onAuto?.(); } }
    if (needed()) raf = requestAnimationFrame(tick); else running = false;
  };
  let onAuto: (() => void) | undefined;
  const wake = () => { if (!running && needed()) { running = true; last = performance.now(); raf = requestAnimationFrame(tick); } };

  // ---- events (each handler only stores numbers) ----------------------------------------------------------------------------------------------
  const onScroll = () => { scrollTarget = scrollY; wake(); };
  const onMove = (e: PointerEvent) => { if (e.pointerType !== 'mouse') return; mx = e.clientX; my = e.clientY; if (!mouseIn) { sx = mx; sy = my; } mouseIn = true; lastMove = performance.now(); wake(); };
  const onLeave = () => { mouseIn = false; };
  const onVis = () => { if (document.hidden) { running = false; cancelAnimationFrame(raf); } else wake(); };
  const onPageHide = (e: PageTransitionEvent) => { running = false; cancelAnimationFrame(raf); if (!e.persisted) destroy(); };
  const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) { scrollTarget = scrollShown = scrollY; wake(); } };

  const resize = (nw: number, nh: number) => {
    const maxDpr = touch || nw < 700 ? 1 : 1.5;
    dpr = Math.min(window.devicePixelRatio || 1, maxDpr); w = Math.max(1, nw); h = Math.max(1, nh); scale = clamp(Math.min(w, h * 1.3) / 900, 0.62, 1.2);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const mobile = w < 700, area = w * h; if (N === 0 || mobile !== wasMobile || Math.abs(area - builtArea) / builtArea > 0.3) { build(); builtArea = area; } wasMobile = mobile;
    drawn = false; wake();
  };
  const destroy = () => {
    running = false; cancelAnimationFrame(raf); stopped = true;
    removeEventListener('scroll', onScroll); removeEventListener('pointermove', onMove); document.removeEventListener('pointerleave', onLeave);
    document.removeEventListener('visibilitychange', onVis); removeEventListener('pagehide', onPageHide); removeEventListener('pageshow', onPageShow);
  };
  addEventListener('scroll', onScroll, { passive: true });
  if (animate && !touch) { addEventListener('pointermove', onMove, { passive: true }); document.addEventListener('pointerleave', onLeave); }
  document.addEventListener('visibilitychange', onVis); addEventListener('pagehide', onPageHide); addEventListener('pageshow', onPageShow);
  scrollTarget = scrollShown = scrollY;

  return {
    resize, destroy,
    setAnchors(a: Anchors) { anchors = a; drawn = false; wake(); },
    setPaused(p: boolean) { paused = p; if (!p) quality = Math.max(quality, 0.55); drawn = false; wake(); },
    setVisible(v: boolean) { hidden = !v; if (v) wake(); else { running = false; cancelAnimationFrame(raf); } },
    onAutoPause(fn: () => void) { onAuto = fn; },
    get active() { return active; },
  };
}
