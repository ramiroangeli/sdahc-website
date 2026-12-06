// Particle field behind the Home (see src/components/ParticleField.astro).
// One canvas 2D loop, one set of ~380 small lit spheres. The same particles change distribution with the scroll (cloud with depth, then
// organised currents, then structured clusters, then a quiet drift), and react to the pointer with a drift of the whole field plus a soft local
// disturbance that springs back. Touch devices get the scroll behaviour only. Nothing here runs per mouse event or per scroll event except
// storing a number; all the work is in one requestAnimationFrame loop that stops when the tab is hidden, the field is invisible or paused.
// same seeded generator as neuron-net.ts (copied, not imported, so the Home does not download the neuron geometry chunk for one line)
const mulberry = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export interface FieldColors { blue: string; sky: string; ice: string; teal: string; white: string; navy: string }
export interface FieldOptions { desktop?: number; mobile?: number; animate: boolean; touch: boolean }

const TAU = Math.PI * 2;
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (t: number) => { t = clamp(t); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
// the minified CSS may serve #fff for #FFFFFF, so short hex is expanded
const rgb = (hex: string) => { let h = hex.replace('#', '').trim(); if (h.length === 3) h = h.replace(/./g, (c) => c + c); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) || 0); };
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(lerp(v, b[i], t)));

/** One lit sphere: a soft halo, a body shaded from a pale highlight to a dark rim, all in the given brand colour. */
function sphereSprite(color: number[], navy: number[]) {
  const S = 64, R = S / 2, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!;
  const halo = g.createRadialGradient(R, R, R * 0.3, R, R, R); halo.addColorStop(0, `rgba(${color},0.28)`); halo.addColorStop(1, `rgba(${color},0)`);
  g.fillStyle = halo; g.fillRect(0, 0, S, S);
  const r = R * 0.6, body = g.createRadialGradient(R - r * 0.36, R - r * 0.4, r * 0.05, R, R, r);
  body.addColorStop(0, `rgb(${mix(color, [255, 255, 255], 0.8)})`); body.addColorStop(0.3, `rgb(${mix(color, [255, 255, 255], 0.2)})`);
  body.addColorStop(0.72, `rgb(${color})`); body.addColorStop(1, `rgb(${mix(color, navy, 0.7)})`);
  g.fillStyle = body; g.beginPath(); g.arc(R, R, r, 0, TAU); g.fill();
  return c;
}
/** A small white reflection, drawn on top of a particle with a changing alpha so the light seems to move. */
function glintSprite() {
  const S = 16, R = S / 2, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(R, R, 0, R, R, R); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S); return c;
}

/** Scroll keyframes (page y -> morph state s, 0 cloud, 1 currents, 2 clusters, 3 quiet; and intensity a). Built from the page's sections. */
export interface Anchors { y: number[]; s: number[]; a: number[]; light: [number, number][]; heroEnd: number }

export function createParticleField(canvas: HTMLCanvasElement, colors: FieldColors, opts: FieldOptions) {
  const { animate, touch } = opts;
  const rand = mulberry(20261205);
  const ctx = canvas.getContext('2d', { alpha: true })!;
  const navy = rgb(colors.navy);
  const palette = [colors.blue, colors.blue, colors.sky, colors.ice, colors.ice, colors.teal, colors.white].map((h) => sphereSprite(rgb(h), navy));
  const glint = glintSprite();

  // ---- particle data (flat typed arrays) --------------------------------------------------------------------------------------------------
  let N = 0, full = 0;
  let z!: Float32Array, ax!: Float32Array, ay!: Float32Array, bu!: Float32Array, bd!: Float32Array, cxk!: Float32Array, cyk!: Float32Array, kind!: Uint8Array, band!: Uint8Array, cl!: Uint8Array;
  let ph!: Float32Array, ph2!: Float32Array, sz!: Float32Array, al!: Float32Array, ox!: Float32Array, oy!: Float32Array, vx!: Float32Array, vy!: Float32Array;
  const BANDS = 4, CLUSTERS = 6;
  const clusterAt = [[0.2, 0.3], [0.5, 0.24], [0.8, 0.32], [0.24, 0.72], [0.52, 0.76], [0.8, 0.7]];

  let w = 1, h = 1, dpr = 1, scale = 1, quality = 1, active = 1, wasMobile = false;
  const build = () => {
    full = w < 700 ? (opts.mobile ?? 150) : (opts.desktop ?? 520); N = full;
    const f = () => new Float32Array(N);
    [z, ax, ay, bu, bd, cxk, cyk, ph, ph2, sz, al, ox, oy, vx, vy] = [f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f()]; kind = new Uint8Array(N); band = new Uint8Array(N); cl = new Uint8Array(N);
    const perCluster = new Array(CLUSTERS).fill(0);
    for (let i = 0; i < N; i++) {
      const d = Math.pow(rand(), 1.45);            // mostly far (small), few near (large): the depth of the cloud
      z[i] = d; ax[i] = -0.08 + rand() * 1.16; ay[i] = -0.08 + rand() * 1.4;
      band[i] = i % BANDS; bu[i] = rand(); bd[i] = (rand() - 0.5) * 0.034; kind[i] = Math.floor(rand() * palette.length);
      const k = i % CLUSTERS; cl[i] = k;
      // lattice slot inside the cluster: rows of a loose grid, so the groups read as structured information
      const n = perCluster[k]++, cols = 8; cxk[i] = (n % cols) - (cols - 1) / 2 + (rand() - 0.5) * 0.35; cyk[i] = Math.floor(n / cols) - 3.2 + (rand() - 0.5) * 0.35;
      ph[i] = rand() * TAU; ph2[i] = rand() * TAU;
      sz[i] = lerp(1.8, 14, Math.pow(d, 1.35)) * (0.85 + rand() * 0.3); al[i] = lerp(0.35, 0.95, d);
    }
  };

  // ---- scroll and pointer state ---------------------------------------------------------------------------------------------------------------
  let anchors: Anchors | null = null, scrollTarget = 0, scrollShown = 0, vel = 0;
  let mx = -9999, my = -9999, sx = -9999, sy = -9999, strength = 0, mouseIn = false, lastMove = 0;
  let paused = false, hidden = false, running = false, raf = 0, last = 0, clock = 0, slow = 0, stopped = false, drawn = false;

  const frameState = (y: number) => {
    // piecewise linear over the anchors, then smoothed between neighbours
    const A = anchors; if (!A) return { s: 0, a: 1 };
    let i = 0; while (i < A.y.length - 2 && y > A.y[i + 1]) i++;
    const t = smooth((y - A.y[i]) / Math.max(1, A.y[i + 1] - A.y[i]));
    return { s: lerp(A.s[i], A.s[i + 1], t), a: lerp(A.a[i], A.a[i + 1], t) };
  };

  const A0 = new Float64Array(5), A1 = new Float64Array(5);   // scratch targets: nothing is allocated per particle or per frame
  // ---- one frame --------------------------------------------------------------------------------------------------------------------------------
  const draw = (dt: number) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const { s, a } = frameState(scrollShown + h * 0.5);
    active = a;
    if (a < 0.01) return;
    const heroP = anchors ? clamp(scrollShown / Math.max(1, anchors.heroEnd)) : 0;            // 0 to 1 across the sticky hero
    const par = (1 - smooth(s)) * heroP;                                                       // depth travel while the hero is read
    const gx = strength * ((sx / w) - 0.5), gy = strength * ((sy / h) - 0.5);                  // whole-field drift towards the pointer side
    const R = 250 * scale, push = 78 * scale, count = Math.floor(N * quality), tt = animate ? clock : 0;
    const sF = Math.floor(s), sT = smooth(s - sF), kick = clamp(vel * 0.018, -46, 46);
    const dimK = anchors ? smooth((heroP - 0.4) / 0.45) * (1 - smooth((scrollShown - anchors.heroEnd) / (h * 0.6))) : 0;   // keep the brand statement legible
    const put = (i: number, zi: number, state: number, o: Float64Array) => {
        let x: number, y: number, zs = zi, ss = 1, as = 1;
        if (state === 0) { x = ax[i] * w; y = ay[i] * h - par * 0.34 * h * (0.15 + zi); }
        else if (state === 1) {
          const b = band[i], u = (bu[i] + tt * 0.011 * (0.35 + zi) + 8) % 1.18 - 0.09, fx = u;
          const bc = 0.17 + b * 0.22 + (fx - 0.5) * -0.2 + Math.sin(fx * 5.2 + b * 1.7 + tt * 0.25) * 0.045;
          x = fx * w; y = (bc + bd[i]) * h; zs = 0.25 + zi * 0.6; ss = 0.85;
        } else if (state === 2) {
          const c = clusterAt[cl[i]], gap = 17 * scale * (0.75 + 0.5 * Math.min(1, h / 700));
          x = c[0] * w + cxk[i] * gap + Math.sin(tt * 0.35 + ph[i]) * 2; y = c[1] * h + cyk[i] * gap + Math.cos(tt * 0.3 + ph2[i]) * 2; zs = 0.5 + (zi - 0.5) * 0.45; ss = 0.8; as = 0.9;
        } else { const e = ax[i] < 0.5 ? ax[i] * 0.34 : 1 - (1 - ax[i]) * 0.34; x = e * w; y = (ay[i] % 1.2) * h; ss = 0.8; as = 0.55; }
        o[0] = x; o[1] = y; o[2] = zs; o[3] = ss; o[4] = as;
    };
    for (let i = 0; i < count; i++) {
      const zi = z[i];
      // targets of each state, in px
      const sway = animate ? 7 * scale * (0.3 + zi) : 0;
      let px = 0, py = 0, zz = zi, sc = 1, aa = 1;
      put(i, zi, sF, A0); if (sF < 3 && sT > 0.001) put(i, zi, sF + 1, A1); else A1.set(A0);
      px = lerp(A0[0], A1[0], sT); py = lerp(A0[1], A1[1], sT); zz = lerp(A0[2], A1[2], sT); sc = lerp(A0[3], A1[3], sT); aa = lerp(A0[4], A1[4], sT);
      px += Math.sin(tt * 0.31 + ph[i]) * sway; py += Math.cos(tt * 0.27 + ph2[i]) * sway;
      if (animate) { px -= gx * 54 * scale * (0.15 + zz); py -= gy * 40 * scale * (0.15 + zz); py -= kick * (zz - 0.35); }
      // local disturbance around the pointer, with a spring on each particle for the inertia and the gradual recovery
      let tx = 0, ty = 0, swell = 0;
      if (animate && strength > 0.01) {
        const dx = px - sx, dy = py - sy, d = Math.hypot(dx, dy);
        if (d < R && d > 0.5) { const k = (1 - d / R); const kk = k * k * (3 - 2 * k) * strength; tx = (dx / d) * kk * push * (0.45 + zz); ty = (dy / d) * kk * push * (0.45 + zz); swell = kk; }
      }
      if (animate && dt > 0) { vx[i] += ((tx - ox[i]) * 55 - vx[i] * 7.5) * dt; vy[i] += ((ty - oy[i]) * 55 - vy[i] * 7.5) * dt; ox[i] += vx[i] * dt; oy[i] += vy[i] * dt; }
      const X = px + ox[i], Y = py + oy[i];
      const r = sz[i] * scale * sc * (0.75 + 0.5 * zz) * (1 + swell * 0.55);
      if (X < -r * 3 || X > w + r * 3 || Y < -r * 3 || Y > h + r * 3) continue;
      // light: a slow wave across the field changes brightness and where the reflection sits
      const wave = 0.5 + 0.5 * Math.sin(tt * 0.45 + X * 0.0035 - Y * 0.0028 + ph[i]);
      let alpha = al[i] * (0.4 + 0.6 * zz) * aa * a * (0.82 + 0.18 * wave) * (1 + swell * 0.4);
      if (dimK > 0) { const ex = (X - w / 2) / (w * 0.36), ey = (Y - h / 2) / (h * 0.22), e = Math.sqrt(ex * ex + ey * ey); if (e < 1.5) alpha *= 1 - dimK * 0.7 * (1 - smooth((e - 0.6) / 0.9)); }
      alpha = Math.min(1, alpha); if (alpha < 0.02) continue;
      ctx.globalAlpha = alpha; const m = r * 2.7; ctx.drawImage(palette[kind[i]], X - m / 2, Y - m / 2, m, m);
      if (r > 3.2) { ctx.globalAlpha = alpha * (0.25 + 0.55 * wave) * 0.8; const gm = r * 1.1; ctx.drawImage(glint, X - r * 0.38 - gm / 2, Y - r * 0.42 - gm / 2, gm, gm); }
    }
    ctx.globalAlpha = 1;
    // the light section (paper) must stay clean: the field is only seen over the dark sections
    // (uses the real scroll, not the eased one: this edge belongs to the page)
    if (anchors) for (const [y0, y1] of anchors.light) { const t = y0 - scrollTarget, b = y1 - scrollTarget; if (b > 0 && t < h) { ctx.globalCompositeOperation = 'destination-out'; ctx.fillRect(0, t, w, b - t); ctx.globalCompositeOperation = 'source-over'; } }
  };

  // ---- loop ---------------------------------------------------------------------------------------------------------------------------------
  const wanted = () => !stopped && !hidden && !document.hidden;
  const easing = () => Math.abs(scrollTarget - scrollShown) > 0.4;
  const hold = () => !animate || paused;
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
    slow = raw > 0.026 ? slow + dt : Math.max(0, slow - dt * 0.5);
    if (slow > 1.2) { slow = 0; if (quality > 0.55) quality = 0.55; else if (dpr > 1) { dpr = 1; canvas.width = Math.round(w); canvas.height = Math.round(h); } else if (quality > 0.35) quality = 0.35; else { quality = 0.35; paused = true; onAuto?.(); } }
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
    const mobile = w < 700; if (N === 0 || mobile !== wasMobile) build(); wasMobile = mobile;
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
