/* ============================================================
   El río: una mancha de acuarela que recorre la página y va
   apareciendo con el scroll. La flora (acuarelas propias) florece
   a sus orillas.

   - Un trazado maestro invisible da la geometría (puntos de paso
     tomados de las secciones: el río curva al lado contrario del
     contenido).
   - El río visible se pinta por tramos (SVG por cada ~900 px) con
     un filtro de acuarela: ondulación del contorno, temblor fino
     del borde y floraciones. Cada tramo comparte el mismo sistema
     de coordenadas, así el ruido es continuo entre tramos.
   - En celulares y tabletas se usa una versión ligera sin filtros.
   - Aparece al bajar un velo de arena difuminado (sólo transform).
     Nada se anima dentro del agua.
   ============================================================ */
(function () {
  const stage = document.querySelector('.stage');
  const reveal = document.getElementById('river-reveal');
  const master = document.getElementById('river-master');
  const floraRoot = document.getElementById('flora');
  if (!stage || !reveal || !master) return;
  const masterPath = master.querySelector('path');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* --- Flora: pieza, posición a lo largo del río (0..1), lado y tamaño --- */
  const FLORA = [
    { at: .05, side: -1, dist: 230, w: 420, src: 'copa-03', speed: .05, rot: -8 },
    { at: .08, side:  1, dist: 150, w: 150, src: 'palma-02', speed: .11, rot: 20 },
    { at: .14, side:  1, dist: 220, w: 380, src: 'copa-01', speed: .05, rot: 12 },
    { at: .19, side: -1, dist: 170, w: 160, src: 'palma-01', speed: .10, rot: -30 },
    { at: .25, side: -1, dist: 260, w: 520, src: 'copa-06', speed: .04, rot: 5 },
    { at: .31, side:  1, dist: 180, w: 300, src: 'copa-05', speed: .07, rot: 60 },
    { at: .37, side:  1, dist: 240, w: 440, src: 'copa-04', speed: .05, rot: -10 },
    { at: .43, side: -1, dist: 160, w: 140, src: 'palma-03', speed: .12, rot: 15 },
    { at: .49, side: -1, dist: 300, w: 760, src: 'selva-02', speed: .03, rot: 0, dim: .8 },
    { at: .56, side:  1, dist: 200, w: 380, src: 'copa-02', speed: .06, rot: -4 },
    { at: .62, side:  1, dist: 150, w: 170, src: 'palma-04', speed: .11, rot: -45 },
    { at: .68, side: -1, dist: 240, w: 460, src: 'copa-03', speed: .05, rot: 170 },
    { at: .74, side:  1, dist: 250, w: 480, src: 'copa-06', speed: .04, rot: -14 },
    { at: .80, side: -1, dist: 160, w: 150, src: 'palma-02', speed: .10, rot: 80 },
    { at: .86, side:  1, dist: 320, w: 760, src: 'selva-02', speed: .03, rot: 180, dim: .8 },
    { at: .92, side: -1, dist: 220, w: 400, src: 'copa-01', speed: .05, rot: 30 },
    { at: .97, side:  1, dist: 230, w: 420, src: 'copa-04', speed: .05, rot: -20 },
  ];

  const coarse = window.matchMedia('(pointer: coarse)');
  const front = document.createElement('div');
  front.className = 'river-front';
  let lite = false, bloomIO = null, stageTop = 0;
  let L = 0, items = [], current = 0, target = 0, raf = null, W = 0, H = 0;
  const clamp = (v) => Math.min(1, Math.max(0, v));

  /* --- Puntos de paso a partir de las secciones ----------------------- */
  function waypoints() {
    const cx = W / 2;
    const narrow = W < 900;
    const amp = narrow ? Math.min(W * 0.26, 120) : Math.min(W * 0.22, 300);
    const pts = [];
    const hero = stage.querySelector('.hero');
    const heroEnd = hero ? hero.offsetTop + hero.offsetHeight : 0;
    pts.push({ x: cx + amp * 0.15, y: heroEnd - 140 });
    stage.querySelectorAll('[data-river]').forEach((sec) => {
      const side = sec.dataset.river === 'left' ? 1 : sec.dataset.river === 'right' ? -1 : 0;
      const y0 = sec.offsetTop, h = sec.offsetHeight;
      pts.push({ x: cx + side * amp * 0.4, y: y0 + h * 0.15 });
      pts.push({ x: cx + side * amp, y: y0 + h * 0.5 });
      pts.push({ x: cx + side * amp * 0.5, y: y0 + h * 0.88 });
    });
    pts.push({ x: cx, y: H + 80 });
    return pts;
  }

  /* --- Catmull-Rom -> Bézier (curva continua y suave) ---------------- */
  function smoothPath(p) {
    let d = `M ${p[0].x} ${p[0].y}`;
    for (let i = 0; i < p.length - 1; i++) {
      const p0 = p[i - 1] || p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] || p2;
      const t = 1.1;
      const c1x = p1.x + (p2.x - p0.x) / 6 * t, c1y = p1.y + (p2.y - p0.y) / 6 * t;
      const c2x = p2.x - (p3.x - p1.x) / 6 * t, c2y = p2.y - (p3.y - p1.y) / 6 * t;
      d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }
    return d;
  }

  /* --- Tramos de río pintados con filtro de acuarela ------------------ */
  const NS = 'http://www.w3.org/2000/svg';
  function el(name, attrs) { const e = document.createElementNS(NS, name); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; }

  // Los tramos se pintan a medida que el río se revela (cada filtro de acuarela
  // es caro de rasterizar); `painted` cuenta los tramos ya creados.
  const CHUNK = 900, M = 160;                    // alto del tramo y margen del filtro
  let riverD = '', painted = 0, paintedW = 0;

  function resetRiver(d) {
    riverD = d; painted = 0; paintedW = W;
    reveal.querySelectorAll('svg.river').forEach((s) => s.remove());
  }

  function paintUpTo(y) {
    const need = Math.min(Math.ceil(H / CHUNK), Math.ceil(Math.max(0, y) / CHUNK));
    while (painted < need) paintChunk(painted++);
  }

  function paintChunk(i) {
    const d = riverD, top = i * CHUNK;
    const narrow = W < 900;
    const k = narrow ? 0.62 : 1;               // grosor en móvil
    const h = Math.min(CHUNK, H - top);
    const svg = el('svg', { class: 'river', viewBox: `0 ${top} ${W} ${h}`, width: W, height: h, 'aria-hidden': 'true' });
    svg.style.top = `${top}px`;
    const defs = el('defs', {});
    // Ambos filtros comparten el meandro grande (misma semilla) para que el agua
    // viva dentro de su orilla; difieren en la variación de ancho y el temblor fino.
    defs.appendChild(filter(`wc-bank-${i}`, top - M, h + 2 * M, { big: [0.0028, 52 * k, 3], mid: [0.016, 18 * k, 41], fine: [0.11, 5 * k, 52], bloom: [0.005, 0.2, 63] }));
    defs.appendChild(filter(`wc-water-${i}`, top - M, h + 2 * M, { big: [0.0028, 52 * k, 3], mid: [0.02, 12 * k, 44], fine: [0.14, 3.5 * k, 55], bloom: [0.012, 0.4, 66] }));
    svg.appendChild(defs);

    const gBank = el('g', { filter: `url(#wc-bank-${i})` });
    gBank.appendChild(el('path', { d, class: 'river__bank', 'stroke-width': 84 * k }));
    gBank.appendChild(el('path', { d, class: 'river__bank-deep', 'stroke-width': 46 * k, transform: `translate(${7 * k} ${4 * k})` }));
    const gWater = el('g', { filter: `url(#wc-water-${i})` });
    gWater.appendChild(el('path', { d, class: 'river__water-rim', 'stroke-width': 24 * k, transform: `translate(${2 * k} ${1 * k})` }));
    gWater.appendChild(el('path', { d, class: 'river__water', 'stroke-width': 17 * k }));
    gWater.appendChild(el('path', { d, class: 'river__water-light', 'stroke-width': 7 * k, transform: `translate(${-4 * k} ${2 * k})` }));
    gWater.appendChild(el('path', { d, class: 'river__pigment', 'stroke-width': 3.5 * k, transform: `translate(${8 * k} ${-1 * k})` }));
    svg.appendChild(gBank); svg.appendChild(gWater);
    reveal.appendChild(svg);
  }

  /* filtro de acuarela: meandro + variación de ancho + temblor fino + floraciones */
  function filter(id, y, h, o) {
    const f = el('filter', { id, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', x: -200, y, width: W + 400, height: h, 'color-interpolation-filters': 'sRGB' });
    let src = 'SourceGraphic';
    [['big', o.big], ['mid', o.mid], ['fine', o.fine]].forEach(([name, [freq, scale, seed]]) => {
      f.appendChild(el('feTurbulence', { type: 'fractalNoise', baseFrequency: freq, numOctaves: 2, seed, result: `n-${name}` }));
      f.appendChild(el('feDisplacementMap', { in: src, in2: `n-${name}`, scale, xChannelSelector: 'R', yChannelSelector: 'G', result: `d-${name}` }));
      src = `d-${name}`;
    });
    const [bf, bmin, bseed] = o.bloom;
    f.appendChild(el('feTurbulence', { type: 'fractalNoise', baseFrequency: bf, numOctaves: 3, seed: bseed, result: 'bloom' }));
    f.appendChild(el('feColorMatrix', { in: 'bloom', type: 'luminanceToAlpha', result: 'bloomA' }));
    const ct = el('feComponentTransfer', { in: 'bloomA', result: 'bloomB' });
    ct.appendChild(el('feFuncA', { type: 'table', tableValues: `${bmin} 1 1` }));
    f.appendChild(ct);
    f.appendChild(el('feComposite', { in: src, in2: 'bloomB', operator: 'in' }));
    return f;
  }

  /* --- Río ligero (celulares y tabletas) -------------------------------
     Los filtros SVG de acuarela se calculan píxel a píxel en la CPU y en un
     celular traban el scroll. Aquí la misma ondulación se calcula una sola
     vez sobre el contorno y se pinta como formas planas. */
  function hash(x, y, s) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;      // -1..1
  }
  function noise(x, y, s) {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash(x0, y0, s), b = hash(x0 + 1, y0, s), c = hash(x0, y0 + 1, s), e = hash(x0 + 1, y0 + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + e) * u * v;
  }

  // misma curva que smoothPath, muestreada con su normal
  function sampleCurve(p, step) {
    const out = [], t = 1.1;
    for (let i = 0; i < p.length - 1; i++) {
      const p0 = p[i - 1] || p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] || p2;
      const bx = [p1.x, p1.x + (p2.x - p0.x) / 6 * t, p2.x - (p3.x - p1.x) / 6 * t, p2.x];
      const by = [p1.y, p1.y + (p2.y - p0.y) / 6 * t, p2.y - (p3.y - p1.y) / 6 * t, p2.y];
      const n = Math.max(2, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / step));
      for (let j = i ? 1 : 0; j <= n; j++) {
        const s = j / n, r = 1 - s;
        const at = (b) => r * r * r * b[0] + 3 * r * r * s * b[1] + 3 * r * s * s * b[2] + s * s * s * b[3];
        const dv = (b) => r * r * (b[1] - b[0]) + 2 * r * s * (b[2] - b[1]) + s * s * (b[3] - b[2]);
        const dx = dv(bx), dy = dv(by), m = Math.hypot(dx, dy) || 1;
        out.push({ x: at(bx), y: at(by), nx: -dy / m, ny: dx / m });
      }
    }
    return out;
  }

  const LAYERS = [ // clase, color, ancho, dx, dy, ondulación, temblor, floración mínima, semilla
    ['river__bank',        '#EFE3BA', 84,   0,  0, 5,   1.6, .6, 41],
    ['river__bank-deep',   '#E6D5A2', 46,   7,  4, 5,   1.6, .5, 42],
    ['river__water-rim',   '#A9CBD3', 24,   2,  1, 3,   1.2, .6, 44],
    ['river__water',       '#C9E2E6', 17,   0,  0, 2.5, 1.1, .7, 44],
    ['river__water-light', '#E2F0F2', 7,   -4,  2, 1.5, .8,  .4, 45],
    ['river__pigment',     '#8FB8C4', 3.5,  8, -1, .8,  .6,  .3, 46],
  ];

  function paintRiverLite(pts) {
    const k = W < 900 ? 0.62 : 1;
    const line = sampleCurve(pts, 5);
    const edges = LAYERS.map(([, , w, dx, dy, mid, fine, , seed]) => line.map((q) => {
      const ox = q.x + (dx + 13 * noise(q.x * .003, q.y * .005, 3)) * k, oy = q.y + dy * k;
      const edge = (side) => {
        const r = side * (w / 2 + mid * noise(q.y * .022, side * 7, seed) + fine * noise(q.y * .16, side * 7, seed + 9)) * k;
        return `${(ox + q.nx * r).toFixed(1)} ${(oy + q.ny * r).toFixed(1)}`;
      };
      return { y: q.y, a: edge(1), b: edge(-1) };
    }));
    const M = 60;
    for (let top = 0, i = 0; top < H; top += CHUNK, i++) {
      const h = Math.min(CHUNK, H - top);
      const svg = el('svg', { class: 'river', viewBox: `0 ${top} ${W} ${h}`, width: W, height: h, 'aria-hidden': 'true' });
      svg.style.top = `${top}px`;
      const defs = el('defs', {});
      svg.appendChild(defs);
      LAYERS.forEach(([cls, color, , , , , , bloom, seed], j) => {
        const part = edges[j].filter((e) => e.y > top - M && e.y < top + h + M);
        if (part.length < 2) return;
        // floraciones: el pigmento se aclara y se carga a lo largo del cauce
        const g = el('linearGradient', { id: `rl-${i}-${j}`, gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: top, y2: top + h });
        for (let y = 0; y <= 20; y++) {
          const a = bloom + (1 - bloom) * Math.min(1, .75 + .75 * noise((top + h * y / 20) * .011, 0, seed + 20));
          g.appendChild(el('stop', { offset: y / 20, 'stop-color': color, 'stop-opacity': a.toFixed(2) }));
        }
        defs.appendChild(g);
        const d = `M${part.map((e) => e.a).join('L')}L${part.map((e) => e.b).reverse().join('L')}Z`;
        const path = el('path', { d, class: cls });
        path.style.fill = `url(#rl-${i}-${j})`;
        svg.appendChild(path);
      });
      reveal.appendChild(svg);
    }
  }

  function build() {
    W = stage.clientWidth; H = stage.offsetHeight;
    stageTop = stage.getBoundingClientRect().top + window.scrollY;
    lite = W < 900 || coarse.matches;
    stage.classList.toggle('is-lite', lite);
    master.setAttribute('viewBox', `0 0 ${W} ${H}`);
    master.setAttribute('width', W); master.setAttribute('height', H);
    const pts = waypoints();
    const d = smoothPath(pts);
    masterPath.setAttribute('d', d);
    L = masterPath.getTotalLength();
    // Solo se vuelve a pintar si la geometría cambió (fuentes, imágenes, resize).
    if (d !== riverD || W !== paintedW) {
      resetRiver(d);
      if (lite) paintRiverLite(pts); else paintUpTo(current + window.innerHeight);
      reveal.appendChild(front);
    }
    placeFlora();
  }

  function placeFlora() {
    if (!floraRoot) return;
    if (!items.length) {
      FLORA.forEach((f) => {
        const div = document.createElement('div');
        div.className = 'flora__item';
        div.innerHTML = `<picture><source srcset="assets/img/wc/${f.src}.webp" type="image/webp"><img src="assets/img/wc/${f.src}.png" alt="" loading="lazy" decoding="async"></picture>`;
        floraRoot.appendChild(div);
        items.push({ ...f, el: div });
      });
    }
    const scale = W < 900 ? 0.55 : 1;
    // lado del río en cada sección (+1: el río va a la derecha del contenido)
    const zones = [...stage.querySelectorAll('[data-river]')].map((sec) => ({
      y0: sec.offsetTop, y1: sec.offsetTop + sec.offsetHeight,
      side: sec.dataset.river === 'left' ? 1 : sec.dataset.river === 'right' ? -1 : 0,
    }));
    items.forEach((it) => {
      const pt = masterPath.getPointAtLength(it.at * L);
      const w = it.w * scale;
      // las piezas grandes se van siempre al lado del río que no tiene contenido
      let side = it.side;
      if (it.w >= 250 && W >= 900) {
        const z = zones.find((z) => pt.y >= z.y0 && pt.y <= z.y1);
        if (z && z.side) side = z.side;
      }
      it.x = pt.x + side * it.dist * scale - w / 2;
      it.y = pt.y - w / 2;
      it.el.style.width = `${w}px`;
      it.el.style.left = `${it.x}px`;
      it.el.style.top = `${it.y}px`;
      it.el.style.setProperty('--rot', `${it.rot}deg`);
      it.el.style.setProperty('--dim', it.dim || 1);
      if (lite) { it.el.style.opacity = ''; it.el.style.transform = ''; }
    });
    // ligera: cada pieza florece con una transición CSS, sin trabajo por cuadro
    if (bloomIO) { bloomIO.disconnect(); bloomIO = null; }
    if (lite) {
      bloomIO = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('is-bloomed', e.isIntersecting)), { rootMargin: '-6% 0px' });
      items.forEach((it) => bloomIO.observe(it.el));
    }
  }

  /* --- Scroll: el río aparece, la flora florece ----------------------- */
  function onScroll() {
    target = window.scrollY + window.innerHeight * 0.9 - stageTop;
    if (!raf) raf = requestAnimationFrame(tick);
  }

  function tick() {
    raf = null;
    const k = reduceMotion ? 1 : 0.08;
    current += (target - current) * k;
    // en saltos largos el velo no puede quedar más de una pantalla atrás
    current = Math.max(current, target - window.innerHeight);
    front.style.transform = `translate3d(0, ${(Math.min(H, current) - 320).toFixed(1)}px, 0)`;
    if (!lite) paintUpTo(current + window.innerHeight);

    const sy = window.scrollY, vh = window.innerHeight;
    if (!lite) items.forEach((it) => {
      const absY = stageTop + it.y + it.w / 2;
      const rel = (absY - sy) / vh;
      let o = 0;
      if (rel < 1.1 && rel > -0.15) o = Math.min(clamp((1.1 - rel) / 0.35), clamp((rel + 0.15) / 0.35));
      const eased = o * o * (3 - 2 * o);
      const drift = reduceMotion ? 0 : (rel - 0.5) * -vh * it.speed;
      const grow = 0.94 + 0.06 * eased;
      it.el.style.opacity = (eased * (it.dim || 1)).toFixed(3);
      it.el.style.transform = `translate3d(0, ${drift.toFixed(1)}px, 0) rotate(var(--rot)) scale(${grow.toFixed(3)})`;
    });
    if (Math.abs(target - current) > 0.5) raf = requestAnimationFrame(tick);
  }

  // En el celular la barra del navegador dispara 'resize' al hacer scroll:
  // sólo se redibuja si de verdad cambió el tamaño del contenido.
  let rt;
  function rebuild() {
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (stage.clientWidth !== W || Math.abs(stage.offsetHeight - H) > 4) build();
      onScroll();
    }, 150);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', rebuild);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(rebuild);
  window.addEventListener('load', rebuild);
  build(); onScroll();
  if ('ResizeObserver' in window) {
    let lastH = 0;
    new ResizeObserver(() => { const h = stage.offsetHeight; if (Math.abs(h - lastH) > 4) { lastH = h; rebuild(); } }).observe(stage);
  }
})();
