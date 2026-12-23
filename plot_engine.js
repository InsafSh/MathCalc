/* MathCalc Studio PWA — быстрый HiDPI 2D и интерактивный 3D-рендерер на чистом Canvas (100% офлайн). */
(function (global) {
  "use strict";

  const PALETTES = {
    light: { bg: "#ffffff", pane: "#f8fafc", fg: "#0f172a", grid: "#e2e8f0", axis: "#64748b", primary: "#3b5bdb", secondary: "#f59f00", accent: "#0ca678", danger: "#e03131", purple: "#7048e8" },
    dark: { bg: "#171c28", pane: "#1d2434", fg: "#e6ebf5", grid: "#2a344c", axis: "#64748b", primary: "#4c6ef5", secondary: "#fcc419", accent: "#20c997", danger: "#ff6b6b", purple: "#b197fc" },
    neon: { bg: "#0e1124", pane: "#131733", fg: "#f1f5ff", grid: "#252f61", axis: "#00e5ff", primary: "#00f0ff", secondary: "#ffea00", accent: "#00ff9f", danger: "#ff2a85", purple: "#c77dff" },
    anime: { bg: "#fffaff", pane: "#f8f0fc", fg: "#2b1f3d", grid: "#e9d8f2", axis: "#9775fa", primary: "#9c36b5", secondary: "#f76707", accent: "#12b886", danger: "#e64980", purple: "#7950f2" },
  };

  function setupCanvas(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(260, Math.round(rect.width));
    const h = Math.max(200, Math.round(rect.height));
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function draw2D(canvas, spec, theme, zoom = 1.0) {
    const pal = PALETTES[theme] || PALETTES.light;
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, w, h);

    const pad = { l: 42, r: 18, t: 28, b: 28 };
    const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;

    let xmin = spec.xmin ?? -8, xmax = spec.xmax ?? 8;
    const cx = 0.5 * (xmin + xmax);
    const spanX = (xmax - xmin) / zoom;
    xmin = cx - spanX / 2; xmax = cx + spanX / 2;

    // Сбор Y-диапазона
    let xs = [], ys = [];
    const N = 420;
    const evalFn = spec.kind === "seq" ? null : spec.fn;
    if (spec.kind === "seq") {
      xs = spec.ns; ys = spec.vals;
      xmin = 0; xmax = Math.max(...xs) + 1;
    } else {
      for (let i = 0; i <= N; i++) {
        const xv = xmin + (spanX * i) / N;
        const yv = evalFn({ x: xv });
        xs.push(xv);
        ys.push(Number.isFinite(yv) && Math.abs(yv) < 120 ? yv : NaN);
      }
    }
    const finiteY = ys.filter(Number.isFinite).sort((a, b) => a - b);
    let ymin = -4, ymax = 4;
    if (finiteY.length > 4) {
      const lo = finiteY[Math.floor(finiteY.length * 0.04)];
      const hi = finiteY[Math.floor(finiteY.length * 0.96)];
      const padY = Math.max(0.8, 0.25 * (hi - lo));
      ymin = Math.max(-60, lo - padY); ymax = Math.min(60, hi + padY);
      if (Math.abs(ymax - ymin) < 0.5) { ymin -= 1; ymax += 1; }
    }
    if (spec.kind === "seq" && spec.limit !== null) {
      ymin = Math.min(ymin, spec.limit - (spec.eps || 0.2) * 2);
      ymax = Math.max(ymax, spec.limit + (spec.eps || 0.2) * 2);
    }

    const tx = x => pad.l + ((x - xmin) / (xmax - xmin)) * pw;
    const ty = y => pad.t + (1 - (y - ymin) / (ymax - ymin)) * ph;

    // Сетка
    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    ctx.font = "11px Segoe UI, sans-serif";
    ctx.fillStyle = pal.fg;
    const nx = 6, ny = 5;
    for (let i = 0; i <= nx; i++) {
      const xv = xmin + ((xmax - xmin) * i) / nx;
      const px = tx(xv);
      ctx.beginPath(); ctx.moveTo(px, pad.t); ctx.lineTo(px, pad.t + ph); ctx.stroke();
      ctx.textAlign = "center"; ctx.fillText(xv.toFixed(1).replace(/\.0$/, ""), px, h - 8);
    }
    for (let j = 0; j <= ny; j++) {
      const yv = ymin + ((ymax - ymin) * j) / ny;
      const py = ty(yv);
      ctx.beginPath(); ctx.moveTo(pad.l, py); ctx.lineTo(pad.l + pw, py); ctx.stroke();
      ctx.textAlign = "right"; ctx.fillText(yv.toFixed(1).replace(/\.0$/, ""), pad.l - 6, py + 4);
    }

    // Оси
    ctx.strokeStyle = pal.axis; ctx.lineWidth = 1.4;
    if (ymin <= 0 && ymax >= 0) { const y0 = ty(0); ctx.beginPath(); ctx.moveTo(pad.l, y0); ctx.lineTo(pad.l + pw, y0); ctx.stroke(); }
    if (xmin <= 0 && xmax >= 0) { const x0 = tx(0); ctx.beginPath(); ctx.moveTo(x0, pad.t); ctx.lineTo(x0, pad.t + ph); ctx.stroke(); }

    // Клиппинг
    ctx.save();
    ctx.beginPath(); ctx.rect(pad.l, pad.t, pw, ph); ctx.clip();

    // Закраска интеграла
    if (spec.kind === "integral") {
      ctx.fillStyle = pal.accent + "33";
      ctx.beginPath();
      const ia = Math.min(spec.a, spec.b), ib = Math.max(spec.a, spec.b);
      let started = false;
      for (let i = 0; i <= 140; i++) {
        const xv = ia + ((ib - ia) * i) / 140;
        const yv = spec.fn({ x: xv });
        if (!Number.isFinite(yv)) continue;
        if (!started) { ctx.moveTo(tx(xv), ty(0)); started = true; }
        ctx.lineTo(tx(xv), ty(yv));
      }
      if (started) { ctx.lineTo(tx(ib), ty(0)); ctx.closePath(); ctx.fill(); }
    }

    // ε-полоса последовательности
    if (spec.kind === "seq" && spec.limit !== null) {
      const yTop = ty(spec.limit + spec.eps), yBot = ty(spec.limit - spec.eps);
      ctx.fillStyle = pal.accent + "25";
      ctx.fillRect(pad.l, yTop, pw, yBot - yTop);
      ctx.strokeStyle = pal.accent; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(pad.l, ty(spec.limit)); ctx.lineTo(pad.l + pw, ty(spec.limit)); ctx.stroke();
      ctx.setLineDash([]);
    }

    // Асимптоты (для study)
    if (spec.oblique) {
      ctx.strokeStyle = pal.secondary; ctx.lineWidth = 1.6; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(tx(xmin), ty(spec.oblique.k * xmin + spec.oblique.b));
      ctx.lineTo(tx(xmax), ty(spec.oblique.k * xmax + spec.oblique.b)); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (spec.vAsymp) {
      ctx.strokeStyle = pal.danger; ctx.setLineDash([5, 4]);
      for (const va of spec.vAsymp) { const px = tx(va); ctx.beginPath(); ctx.moveTo(px, pad.t); ctx.lineTo(px, pad.t + ph); ctx.stroke(); }
      ctx.setLineDash([]);
    }

    // Основная кривая
    if (spec.kind === "seq") {
      ctx.fillStyle = pal.primary;
      for (let i = 0; i < xs.length; i++) {
        if (!Number.isFinite(ys[i])) continue;
        ctx.beginPath(); ctx.arc(tx(xs[i]), ty(ys[i]), 3.5, 0, Math.PI * 2); ctx.fill();
      }
    } else {
      ctx.strokeStyle = pal.primary; ctx.lineWidth = 2.4;
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i < xs.length; i++) {
        const yv = ys[i];
        if (!Number.isFinite(yv) || (i > 0 && Number.isFinite(ys[i - 1]) && Math.abs(yv - ys[i - 1]) > (ymax - ymin) * 0.9)) {
          pen = false; continue;
        }
        const px = tx(xs[i]), py = ty(yv);
        if (!pen) { ctx.moveTo(px, py); pen = true; } else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Доп. линии (касательная / нормаль / первообразная)
    const drawExtra = (efn, color, dash) => {
      if (!efn) return;
      ctx.strokeStyle = color; ctx.lineWidth = 1.8;
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath(); let pen = false;
      for (let i = 0; i <= 160; i++) {
        const xv = xmin + (spanX * i) / 160;
        const yv = efn({ x: xv });
        if (!Number.isFinite(yv) || Math.abs(yv) > 100) { pen = false; continue; }
        if (!pen) { ctx.moveTo(tx(xv), ty(yv)); pen = true; } else ctx.lineTo(tx(xv), ty(yv));
      }
      ctx.stroke(); ctx.setLineDash([]);
    };
    if (spec.kind === "tangent") {
      drawExtra(spec.tanFn, pal.secondary, [6, 4]);
      drawExtra(spec.normFn, pal.accent, [3, 3]);
      ctx.fillStyle = pal.danger; ctx.beginPath(); ctx.arc(tx(spec.x0), ty(spec.y0), 5, 0, Math.PI * 2); ctx.fill();
    }
    if (spec.kind === "integral") drawExtra(spec.antiFn, pal.accent, null);
    if (spec.kind === "limit" && spec.limit !== null) {
      ctx.strokeStyle = pal.accent; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(pad.l, ty(spec.limit)); ctx.lineTo(pad.l + pw, ty(spec.limit)); ctx.stroke(); ctx.setLineDash([]);
      if (spec.a !== null) {
        ctx.fillStyle = pal.bg; ctx.strokeStyle = pal.accent; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.arc(tx(spec.a), ty(spec.limit), 5.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }

    // Маркеры экстремумов и перегибов
    ctx.font = "bold 11px Segoe UI, sans-serif";
    ctx.textAlign = "left";
    for (const e of (spec.extrema || [])) {
      const col = e.type === "max" ? pal.accent : pal.purple;
      const px = tx(e.x), py = ty(e.y);
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillText(`${e.type} (${e.x.toFixed(1)}; ${e.y.toFixed(1)})`, px + 8, e.type === "max" ? py - 8 : py + 15);
    }
    for (const inf of (spec.inflections || [])) {
      const px = tx(inf.x), py = ty(inf.y);
      ctx.fillStyle = pal.secondary;
      ctx.beginPath(); ctx.moveTo(px, py - 5); ctx.lineTo(px + 5, py); ctx.lineTo(px, py + 5); ctx.lineTo(px - 5, py); ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    // Заголовок
    ctx.fillStyle = pal.fg; ctx.font = "bold 12px Segoe UI, sans-serif"; ctx.textAlign = "center";
    ctx.fillText(spec.title || "", w / 2, 18);
  }

  function draw3D(canvas, spec, theme, view = { yaw: -0.75, pitch: 0.45, zoom: 1.0 }) {
    const pal = PALETTES[theme] || PALETTES.light;
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, w, h);

    // Сбор точек для масштабирования
    const pts = [[0, 0, 0]];
    if (spec.kind === "pyramid3d") pts.push(spec.A, spec.B, spec.C, spec.D);
    else if (spec.kind === "vectors3d") {
      for (const v of spec.vectors || []) { pts.push(v.o, [v.o[0] + v.v[0], v.o[1] + v.v[1], v.o[2] + v.v[2]]); }
      for (const p of spec.points || []) pts.push(p.p);
    }
    const center = [0, 1, 2].map(i => pts.reduce((s, p) => s + p[i], 0) / pts.length);
    const maxR = Math.max(2.5, ...pts.map(p => Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2])));
    const scale = (Math.min(w, h) * 0.34 / maxR) * (view.zoom || 1.0);
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);

    function proj(p) {
      const dx = p[0] - center[0], dy = p[1] - center[1], dz = p[2] - center[2];
      const rx = dx * cy - dy * sy;
      const ry = dx * sy + dy * cy;
      const rz = dz * cp - ry * sp;
      const depth = ry * cp + dz * sp;
      return { x: w / 2 + rx * scale, y: h / 2 - rz * scale, d: depth };
    }

    // Оси координат
    const axLen = maxR * 0.9;
    const drawAxis = (end, lbl, col) => {
      const a = proj([0, 0, 0]), b = proj(end);
      ctx.strokeStyle = col; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.fillStyle = col; ctx.font = "bold 12px Segoe UI, sans-serif";
      ctx.fillText(lbl, b.x + 5, b.y + 4);
    };
    drawAxis([axLen, 0, 0], "X", pal.danger);
    drawAxis([0, axLen, 0], "Y", pal.accent);
    drawAxis([0, 0, axLen], "Z", pal.primary);

    if (spec.kind === "pyramid3d") {
      const faces = [
        { pts: [spec.A, spec.B, spec.C], col: pal.accent },
        { pts: [spec.A, spec.B, spec.D], col: pal.primary },
        { pts: [spec.B, spec.C, spec.D], col: pal.secondary },
        { pts: [spec.A, spec.C, spec.D], col: pal.purple },
      ].map(f => {
        const pp = f.pts.map(proj);
        return { pp, col: f.col, depth: pp.reduce((s, q) => s + q.d, 0) / 3 };
      }).sort((a, b) => b.depth - a.depth);
      for (const f of faces) {
        ctx.fillStyle = f.col + "36"; ctx.strokeStyle = pal.fg; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(f.pp[0].x, f.pp[0].y); ctx.lineTo(f.pp[1].x, f.pp[1].y); ctx.lineTo(f.pp[2].x, f.pp[2].y); ctx.closePath();
        ctx.fill(); ctx.stroke();
      }
      for (const [lbl, pt, col] of [["A", spec.A, pal.primary], ["B", spec.B, pal.secondary], ["C", spec.C, pal.purple], ["D", spec.D, pal.accent]]) {
        const q = proj(pt);
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(q.x, q.y, 5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = pal.fg; ctx.font = "bold 11px Segoe UI, sans-serif";
        ctx.fillText(`${lbl}(${pt.join(";")})`, q.x + 7, q.y - 6);
      }
    } else if (spec.kind === "vectors3d") {
      for (const v of spec.vectors || []) {
        const p1 = proj(v.o), p2 = proj([v.o[0] + v.v[0], v.o[1] + v.v[1], v.o[2] + v.v[2]]);
        const col = pal[v.color] || pal.primary;
        ctx.strokeStyle = col; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
        // Стрелка
        const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.moveTo(p2.x, p2.y);
        ctx.lineTo(p2.x - 10 * Math.cos(ang - 0.35), p2.y - 10 * Math.sin(ang - 0.35));
        ctx.lineTo(p2.x - 10 * Math.cos(ang + 0.35), p2.y - 10 * Math.sin(ang + 0.35));
        ctx.closePath(); ctx.fill();
        ctx.font = "bold 11px Segoe UI, sans-serif";
        ctx.fillText(v.label || "", p2.x + 6, p2.y - 5);
      }
      for (const p of spec.points || []) {
        const q = proj(p.p);
        ctx.fillStyle = pal[p.color] || pal.primary;
        ctx.beginPath(); ctx.arc(q.x, q.y, 4.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = pal.fg; ctx.fillText(p.label, q.x + 6, q.y + 4);
      }
    }

    ctx.fillStyle = pal.fg; ctx.font = "bold 12px Segoe UI, sans-serif"; ctx.textAlign = "center";
    ctx.fillText(spec.title || "3D-сцена", w / 2, 18);
  }

  global.PlotEngine = { draw2D, draw3D };
})(window);
