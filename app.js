/* MathCalc Studio PWA — контроллер интерфейса, тем, анимации чиби-девочки и Service Worker. */
(function () {
  "use strict";

  const WALLPAPERS = [
    "assets/anime_twilight.jpg",
    "assets/anime_station.jpg",
    "assets/anime_sakura.jpg",
  ];
  const PHRASES = [
    "Ура! Ты молодец! ♡",
    "Матанализ — легко! ✨",
    "Давай ещё задачку! 🌸",
    "Мяу~ всё получится! ♪",
    "Прыг-скок! Отличная работа! ♡",
  ];
  const KEYPAD = [
    ["√", "sqrt()"], ["π", "pi"], ["e", "e"], ["x²", "^2"], ["a/b", "/"],
    ["sin", "sin()"], ["cos", "cos()"], ["tg", "tg()"], ["ln", "ln()"], ["|x|", "||"],
  ];

  const REF_HTML = `
    <h3>Линейная алгебра</h3>
    <p>Δ₂ = a₁₁a₂₂ − a₁₂a₂₁ · A⁻¹ = (1/Δ)·Cᵀ · СЛАУ совместна ⇔ rank(A) = rank([A|B]).</p>
    <h3>Векторы 3D</h3>
    <p>a·b = |a||b|cos φ · S_△ = ½|a×b| · V_пар = |(a,b,c)| · V_пир = ⅙|(a,b,c)|.</p>
    <h3>Матанализ</h3>
    <p>lim(sin x/x) = 1 · lim(1+1/x)ˣ = e · (uv)' = u'v+uv' · f'&gt;0 возр., f''&lt;0 выпукла.</p>
    <h3>Интегралы</h3>
    <p>∫u dv = uv − ∫v du · R(−cos,sin)=−R ⇒ t=sin x · R(cos,−sin)=−R ⇒ t=cos x · R(−cos,−sin)=R ⇒ t=tg x.</p>
  `;

  const state = {
    theme: localStorage.getItem("mc_theme") || "anime",
    wpIdx: Number(localStorage.getItem("mc_wp") || 0) % WALLPAPERS.length,
    chapter: "calc",
    taskId: "app_curve_study",
    gameId: Games.LIST[0].id,
    lastResult: null,
    lastInput: null,
    plotZoom: 1.0,
    view3d: { yaw: -0.75, pitch: 0.45, zoom: 1.0 },
    history: JSON.parse(localStorage.getItem("mc_hist") || "[]"),
    mascotOpen: false,
    mascotRaf: null,
    mascotStart: 0,
    particles: [],
  };

  const $ = (id) => document.getElementById(id);

  // ==================== Темы и аниме-обои ====================
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    $("themeSelect").value = theme;
    localStorage.setItem("mc_theme", theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.content = theme === "anime" ? "#e64980" : (theme === "neon" ? "#00e5ff" : (theme === "dark" ? "#0f131b" : "#f4f6fa"));
    updateBg();
    if (theme !== "anime") setMascotOpen(false);
    renderPlot();
  }
  function updateBg() {
    $("animeBg").style.backgroundImage = `url('${WALLPAPERS[state.wpIdx]}')`;
  }
  $("themeSelect").addEventListener("change", (e) => applyTheme(e.target.value));
  $("wpBtn").addEventListener("click", () => {
    state.wpIdx = (state.wpIdx + 1) % WALLPAPERS.length;
    localStorage.setItem("mc_wp", String(state.wpIdx));
    updateBg();
    showToast("Аниме-фон обновлён");
  });

  // ==================== Навигация по главам и задачам ====================
  function selectChapter(ch, loadFirst = true) {
    const isGames = ch === "games";
    if (isGames && state.chapter === "games") return; // keep the running game
    state.chapter = ch;
    $("taskGrid").classList.toggle("hidden", isGames);
    $("gamesGrid").classList.toggle("hidden", !isGames);
    if (!isGames) Games.unmount();
    document.querySelectorAll(".chapter-tab").forEach((b) => b.classList.toggle("active", b.dataset.ch === ch));
    const ribbon = $("subRibbon");
    ribbon.innerHTML = "";
    const tasks = isGames ? Games.LIST : MathEngine.TASKS.filter((t) => t.chapter === ch);
    for (const t of tasks) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sub-chip" + (t.id === state.taskId ? " active" : "");
      btn.textContent = t.short;
      btn.addEventListener("click", () => (isGames ? selectGame(t.id) : selectTask(t.id)));
      ribbon.appendChild(btn);
    }
    if (isGames) selectGame(state.gameId);
    else if (loadFirst && tasks.length) selectTask(tasks[0].id);
  }
  function selectGame(gameId) {
    state.gameId = gameId;
    const game = Games.LIST.find((g) => g.id === gameId);
    document.querySelectorAll(".sub-chip").forEach((b) => b.classList.toggle("active", b.textContent === game.short));
    Games.mount(gameId, $("gamesGrid"), { toast: showToast });
  }
  document.querySelectorAll(".chapter-tab").forEach((btn) =>
    btn.addEventListener("click", () => selectChapter(btn.dataset.ch, true))
  );

  function selectTask(taskId) {
    const task = MathEngine.TASKS.find((t) => t.id === taskId);
    if (!task) return;
    state.taskId = taskId;
    if (state.chapter !== task.chapter) selectChapter(task.chapter, false);
    document.querySelectorAll(".sub-chip").forEach((b) => b.classList.toggle("active", b.textContent === task.short));

    $("taskTitle").textContent = task.title;
    $("taskSection").textContent = task.section;

    // Пресеты
    const prow = $("presetRow");
    prow.innerHTML = "";
    task.examples.forEach((ex, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip-btn" + (i === 0 ? " active" : "");
      b.textContent = ex.name;
      b.addEventListener("click", () => {
        prow.querySelectorAll(".chip-btn").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        setValues(ex.values);
        solveCurrent(false);
      });
      prow.appendChild(b);
    });

    // Поля ввода
    const form = $("formFields");
    form.innerHTML = "";
    state.lastInput = null;
    const rows = {};
    for (const f of task.fields) {
      const grp = document.createElement("div");
      grp.className = "field-grp";
      const lbl = document.createElement("label");
      lbl.textContent = f.label;
      const inp = document.createElement(f.type === "textarea" ? "textarea" : "input");
      inp.dataset.key = f.key;
      inp.value = f.default || "";
      inp.addEventListener("focus", () => { state.lastInput = inp; });
      if (f.type !== "textarea") {
        inp.addEventListener("keydown", (e) => { if (e.key === "Enter") solveCurrent(true); });
      }
      grp.append(lbl, inp);
      if (!state.lastInput) state.lastInput = inp;
      if (f.row) {
        if (!rows[f.row]) {
          rows[f.row] = document.createElement("div");
          rows[f.row].className = "field-row";
          form.appendChild(rows[f.row]);
        }
        rows[f.row].appendChild(grp);
      } else {
        form.appendChild(grp);
      }
    }
    if (task.examples.length) setValues(task.examples[0].values);
    state.plotZoom = 1.0;
    solveCurrent(false);
  }

  function setValues(vals) {
    for (const [k, v] of Object.entries(vals)) {
      const el = $("formFields").querySelector(`[data-key="${k}"]`);
      if (el) el.value = v;
    }
  }
  function getValues() {
    const out = {};
    $("formFields").querySelectorAll("[data-key]").forEach((el) => { out[el.dataset.key] = el.value; });
    return out;
  }

  // Клавиатура
  const kp = $("keypad");
  for (const [lbl, tok] of KEYPAD) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "kp-btn"; b.textContent = lbl;
    b.addEventListener("click", () => {
      const target = state.lastInput || $("formFields").querySelector("input, textarea");
      if (!target) return;
      const s = target.selectionStart ?? target.value.length;
      const e = target.selectionEnd ?? target.value.length;
      target.value = target.value.slice(0, s) + tok + target.value.slice(e);
      const off = tok.endsWith("()") || tok === "||" ? tok.length - 1 : tok.length;
      target.focus();
      target.setSelectionRange(s + off, s + off);
    });
    kp.appendChild(b);
  }

  // ==================== Вычисление и отображение ====================
  function solveCurrent(saveHist = true) {
    const task = MathEngine.TASKS.find((t) => t.id === state.taskId);
    if (!task) return;
    try {
      const vals = getValues();
      const res = task.solve(vals);
      state.lastResult = res;
      $("solutionBody").innerHTML = res.html;
      // KPI
      const kg = $("kpiGrid");
      kg.innerHTML = "";
      for (const [kLbl, kVal, kCol] of res.kpis) {
        const box = document.createElement("div");
        box.className = `kpi-box kpi-${kCol}`;
        box.innerHTML = `<div class="kpi-lbl">${MathEngine.esc(kLbl)}</div><div class="kpi-val">${MathEngine.esc(kVal)}</div>`;
        kg.appendChild(box);
      }
      // График
      const hasPlot = Boolean(res.plot2d || res.plot3d);
      $("plotCard").classList.toggle("hidden", !hasPlot);
      $("view3dRow").classList.toggle("hidden", !res.plot3d);
      $("plotTitle").textContent = res.plot3d ? "3D-сцена" : "График функции";
      if (hasPlot) requestAnimationFrame(renderPlot);

      if (saveHist) {
        state.history.unshift({
          time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
          taskId: task.id, title: task.title, values: vals, short: res.short,
        });
        state.history = state.history.slice(0, 30);
        localStorage.setItem("mc_hist", JSON.stringify(state.history));
        showToast("Решено ✓");
      }
    } catch (err) {
      $("solutionBody").innerHTML = `<div class="answer-box" style="border-color:#ef4444;color:#ef4444;"><b>Ошибка:</b> ${MathEngine.esc(err.message)}</div>`;
      showToast("Проверьте ввод");
    }
  }
  $("solveBtn").addEventListener("click", () => solveCurrent(true));

  function renderPlot() {
    const res = state.lastResult;
    const canvas = $("plotCanvas");
    if (!res || !canvas || state.chapter === "games") return; // the plot is hidden on the games tab
    if (res.plot3d) PlotEngine.draw3D(canvas, res.plot3d, state.theme, state.view3d);
    else if (res.plot2d) PlotEngine.draw2D(canvas, res.plot2d, state.theme, state.plotZoom);
  }
  window.addEventListener("resize", () => { if (state.lastResult) renderPlot(); });

  $("zoomInBtn").addEventListener("click", () => {
    if (state.lastResult?.plot3d) state.view3d.zoom *= 1.2; else state.plotZoom *= 1.25;
    renderPlot();
  });
  $("zoomOutBtn").addEventListener("click", () => {
    if (state.lastResult?.plot3d) state.view3d.zoom /= 1.2; else state.plotZoom = Math.max(0.25, state.plotZoom / 1.25);
    renderPlot();
  });
  $("resetPlotBtn").addEventListener("click", () => {
    state.plotZoom = 1.0;
    state.view3d = { yaw: -0.75, pitch: 0.45, zoom: 1.0 };
    renderPlot();
  });
  $("savePngBtn").addEventListener("click", () => {
    const link = document.createElement("a");
    link.download = "mathcalc_plot.png";
    link.href = $("plotCanvas").toDataURL("image/png");
    link.click();
    showToast("PNG сохранён");
  });
  document.querySelectorAll("#view3dRow .chip-btn").forEach((b) =>
    b.addEventListener("click", () => {
      state.view3d.yaw = Number(b.dataset.yaw);
      state.view3d.pitch = Number(b.dataset.pitch);
      renderPlot();
    })
  );

  // Вращение 3D пальцем / мышью
  let drag = null;
  const pCanvas = $("plotCanvas");
  pCanvas.addEventListener("pointerdown", (e) => {
    if (!state.lastResult?.plot3d) return;
    drag = { x: e.clientX, y: e.clientY, yaw: state.view3d.yaw, pitch: state.view3d.pitch };
    pCanvas.setPointerCapture(e.pointerId);
  });
  pCanvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    state.view3d.yaw = drag.yaw + (e.clientX - drag.x) * 0.01;
    state.view3d.pitch = Math.max(-1.55, Math.min(1.55, drag.pitch + (e.clientY - drag.y) * 0.01));
    renderPlot();
  });
  pCanvas.addEventListener("pointerup", () => { drag = null; });

  // ==================== Копирование, Справочник, История ====================
  $("copyBtn").addEventListener("click", () => {
    const txt = $("solutionBody").innerText;
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => showToast("Решение скопировано"));
    else showToast("Выделите текст для копирования");
  });
  $("refBtn").addEventListener("click", () => {
    $("modalTitle").textContent = "Справочник";
    $("modalBody").innerHTML = REF_HTML;
    $("modalOverlay").classList.remove("hidden");
  });
  $("historyBtn").addEventListener("click", () => {
    $("modalTitle").textContent = "История вычислений";
    const body = $("modalBody");
    if (!state.history.length) {
      body.innerHTML = `<p class="muted">История пока пуста.</p>`;
    } else {
      body.innerHTML = state.history.map((h, i) => `<div class="hist-item" data-i="${i}"><b>${MathEngine.esc(h.title)}</b> <span class="muted">${h.time}</span><br><code>${MathEngine.esc(h.short)}</code></div>`).join("");
      body.querySelectorAll(".hist-item").forEach((el) =>
        el.addEventListener("click", () => {
          const item = state.history[Number(el.dataset.i)];
          $("modalOverlay").classList.add("hidden");
          selectTask(item.taskId);
          setValues(item.values);
          solveCurrent(false);
        })
      );
    }
    $("modalOverlay").classList.remove("hidden");
  });
  $("modalCloseBtn").addEventListener("click", () => $("modalOverlay").classList.add("hidden"));
  $("modalOverlay").addEventListener("click", (e) => { if (e.target === $("modalOverlay")) $("modalOverlay").classList.add("hidden"); });

  function showToast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(showToast._tm);
    showToast._tm = setTimeout(() => t.classList.add("hidden"), 1800);
  }

  // ==================== Анимация чиби-девочки (правый край / свайп / тап) ====================
  function setMascotOpen(open) {
    if (open && state.theme !== "anime") return;
    if (state.mascotOpen === open) return;
    state.mascotOpen = open;
    document.body.classList.toggle("mascot-open", open);
    if (open) {
      $("mascotBubble").textContent = PHRASES[Math.floor(Math.random() * PHRASES.length)];
      state.mascotStart = performance.now();
      state.particles = Array.from({ length: 12 }, () => spawnParticle(true));
      startMascotLoop();
    } else if (state.mascotRaf) {
      cancelAnimationFrame(state.mascotRaf);
      state.mascotRaf = null;
    }
  }
  function spawnParticle(randY = false) {
    const c = $("mascotParticles");
    return {
      x: Math.random() * (c.width || 300),
      y: randY ? Math.random() * (c.height || 600) : (c.height || 600) * 0.85,
      vy: 45 + Math.random() * 55,
      size: 10 + Math.random() * 10,
      life: 1.8 + Math.random() * 1.6,
      kind: Math.random() > 0.45 ? "heart" : "star",
      color: ["#ff6b9d", "#ff8cc8", "#ffd43b", "#b197fc", "#ffffff"][Math.floor(Math.random() * 5)],
    };
  }
  function startMascotLoop() {
    const wrap = $("mascotWrap"), img = $("mascotImg"), sh = $("mascotShadow");
    const cv = $("mascotParticles"), ctx = cv.getContext("2d");
    let last = performance.now();
    function frame(now) {
      if (!state.mascotOpen) return;
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const t = (now - state.mascotStart) / 1000;
      const cycle = t * 4.4;
      const hop = Math.abs(Math.sin(cycle));
      const isAir = hop > 0.20;
      const desired = isAir ? "assets/chibi_jump.png" : "assets/chibi_idle.png";
      if (!img.getAttribute("src").endsWith(desired)) img.src = desired;
      const sx = hop < 0.16 ? 1.06 - hop * 0.35 : 0.97;
      const sy = hop < 0.16 ? 0.93 + hop * 0.45 : 1.04;
      const tilt = Math.sin(cycle * 0.5) * 4;
      wrap.style.transform = `translateY(${-hop * 66}px) rotate(${tilt}deg) scale(${sx}, ${sy})`;
      sh.style.transform = `scaleX(${1 - hop * 0.35})`;
      sh.style.opacity = String(0.9 - hop * 0.5);

      // Частицы
      const r = cv.getBoundingClientRect();
      if (cv.width !== Math.round(r.width) || cv.height !== Math.round(r.height)) {
        cv.width = Math.round(r.width); cv.height = Math.round(r.height);
      }
      ctx.clearRect(0, 0, cv.width, cv.height);
      if (state.particles.length < 14 && Math.random() < 0.25) state.particles.push(spawnParticle(false));
      state.particles = state.particles.filter((p) => p.life > 0);
      for (const p of state.particles) {
        p.y -= p.vy * dt; p.life -= dt;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(0.9, p.life));
        ctx.fillStyle = p.color;
        ctx.translate(p.x, p.y);
        const s = p.size;
        ctx.beginPath();
        if (p.kind === "heart") {
          ctx.moveTo(0, s * 0.8);
          ctx.bezierCurveTo(-s * 1.3, -s * 0.1, -s, -s * 1.2, 0, -s * 0.4);
          ctx.bezierCurveTo(s, -s * 1.2, s * 1.3, -s * 0.1, 0, s * 0.8);
        } else {
          ctx.moveTo(0, -s); ctx.quadraticCurveTo(0, 0, s, 0);
          ctx.quadraticCurveTo(0, 0, 0, s); ctx.quadraticCurveTo(0, 0, -s, 0);
          ctx.quadraticCurveTo(0, 0, 0, -s);
        }
        ctx.fill();
        ctx.restore();
      }
      state.mascotRaf = requestAnimationFrame(frame);
    }
    state.mascotRaf = requestAnimationFrame(frame);
  }

  $("edgeHandle").addEventListener("click", () => setMascotOpen(true));
  $("mascotBackBtn").addEventListener("click", () => setMascotOpen(false));
  // Десктоп: наведение на правый край открывает, возврат мыши влево закрывает
  document.addEventListener("mousemove", (e) => {
    if (state.theme !== "anime") return;
    const w = window.innerWidth;
    if (!state.mascotOpen && e.clientX >= w - 26) setMascotOpen(true);
    else if (state.mascotOpen && e.clientX <= w * 0.50) setMascotOpen(false);
  });
  // Телефон: свайп от правого края открывает, свайп вправо закрывает
  let touchStartX = null;
  document.addEventListener("touchstart", (e) => { touchStartX = e.touches[0].clientX; }, { passive: true });
  document.addEventListener("touchend", (e) => {
    if (touchStartX === null || state.theme !== "anime") return;
    const endX = e.changedTouches[0].clientX;
    const w = window.innerWidth;
    if (!state.mascotOpen && touchStartX >= w - 45 && touchStartX - endX > 45) setMascotOpen(true);
    else if (state.mascotOpen && endX - touchStartX > 65) setMascotOpen(false);
    touchStartX = null;
  }, { passive: true });

  // ==================== Старт и офлайн Service Worker ====================
  applyTheme(state.theme);
  selectChapter("calc", false);
  selectTask("app_curve_study");

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
})();
