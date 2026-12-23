/* MathCalc Studio PWA — mini-games: "Guess the number" (two modes) and "Quick math". */
(function (global) {
  "use strict";

  const STORE_KEY = "mc_games";
  const RANGE_LIMIT = 1000000;
  const SPRINT_SECONDS = 60;

  // ===================== Helpers =====================
  const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const pick = (arr) => arr[randInt(0, arr.length - 1)];

  function plural(n, one, few, many) {
    const d = n % 10, h = n % 100;
    if (d === 1 && h !== 11) return `${n} ${one}`;
    if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return `${n} ${few}`;
    return `${n} ${many}`;
  }
  const attemptsText = (n) => plural(n, "попытка", "попытки", "попыток");

  // Strict integer parsing: returns null for anything that is not a whole number
  function parseIntStrict(raw) {
    const s = String(raw).trim().replace("−", "-");
    return /^[+-]?\d{1,9}$/.test(s) ? Number(s) : null;
  }

  // Attempts that are always enough with binary search over `size` numbers
  function optimalAttempts(size) {
    let k = 0;
    while (2 ** k - 1 < size) k++;
    return k;
  }

  function loadBest() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
  }
  // Saves the result if it beats the stored one; returns true on a new record
  function saveBest(key, value, isBetter) {
    const best = loadBest();
    if (best[key] !== undefined && !isBetter(value, best[key])) return false;
    best[key] = value;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(best)); } catch { /* storage is unavailable */ }
    return true;
  }

  const kpiHtml = (items) => items.map(([lbl, val, col]) =>
    `<div class="kpi-box kpi-${col}"><div class="kpi-lbl">${lbl}</div><div class="kpi-val">${val}</div></div>`).join("");

  const stepHtml = (badge, title, body) =>
    `<div class="step-row"><div class="step-badge">${badge}</div><div class="step-body"><div class="step-title">${title}</div>${body}</div></div>`;

  function setActiveChip(row, btn) {
    row.querySelectorAll(".chip-btn").forEach((b) => b.classList.toggle("active", b === btn));
  }

  // Shared two-column layout: settings and KPIs on the left, play area and log on the right
  function layout(root, { title, section, settings, logTitle }) {
    root.innerHTML = `
      <div class="col-left">
        <section class="card">
          <div class="card-head"><h2>${title}</h2><span class="muted">${section}</span></div>
          ${settings}
          <button class="solve-btn" data-el="start" type="button">▶ &nbsp;Начать игру</button>
        </section>
        <section class="card">
          <div class="card-head"><h2>Краткая сводка</h2></div>
          <div class="kpi-grid" data-el="kpis"></div>
        </section>
      </div>
      <div class="col-right">
        <section class="card">
          <div class="card-head"><h2>Игровое поле</h2></div>
          <div class="game-stage" data-el="stage"></div>
        </section>
        <section class="card">
          <div class="card-head"><h2>${logTitle}</h2></div>
          <div class="solution-body" data-el="log"></div>
        </section>
      </div>`;
    return (name) => root.querySelector(`[data-el="${name}"]`);
  }

  // On phones the play area is below the settings, so bring it into view when a round starts
  function revealStage(stage) {
    const r = stage.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) stage.scrollIntoView({ block: "center" });
  }

  // ===================== Game 1. Guess the number =====================
  function mountGuess(root, { toast }) {
    const el = layout(root, {
      title: "Угадай число", section: "Мини-игры", logTitle: "Ход игры",
      settings: `
        <div class="preset-row" data-el="modes">
          <button class="chip-btn active" data-mode="player" type="button">Угадываю я</button>
          <button class="chip-btn" data-mode="app" type="button">Угадывает приложение</button>
        </div>
        <div class="field-row">
          <div class="field-grp"><label for="gameFrom">От:</label><input id="gameFrom" data-el="from" value="1" autocomplete="off" /></div>
          <div class="field-grp"><label for="gameTo">До:</label><input id="gameTo" data-el="to" value="100" autocomplete="off" /></div>
        </div>
        <div class="preset-row game-ranges" data-el="ranges">
          <button class="chip-btn" data-to="10" type="button">1–10</button>
          <button class="chip-btn active" data-to="100" type="button">1–100</button>
          <button class="chip-btn" data-to="1000" type="button">1–1000</button>
        </div>`,
    });

    let mode = "player";
    let g = null; // current round: { from, to, lo, hi, secret, guess, attempts, log }

    function renderKpis() {
      if (!g) { el("kpis").innerHTML = kpiHtml([["Попытки", "—", "mint"], ["Осталось вариантов", "—", "blue"]]); return; }
      const best = loadBest()[`guess:${g.from}:${g.to}`];
      const items = [
        ["Попытки", g.attempts, "mint"],
        ["Осталось вариантов", Math.max(0, g.hi - g.lo + 1), "blue"],
        ["Всегда хватит", attemptsText(optimalAttempts(g.to - g.from + 1)), "purple"],
      ];
      if (mode === "player") items.push(["Рекорд", best === undefined ? "—" : attemptsText(best), "amber"]);
      el("kpis").innerHTML = kpiHtml(items);
    }
    function renderLog() {
      el("log").innerHTML = g && g.log.length
        ? g.log.map((r, i) => stepHtml(i + 1, r.title, r.body)).reverse().join("")
        : `<span class="muted">Здесь появятся ваши ходы.</span>`;
    }
    function renderIdle() {
      g = null;
      el("stage").innerHTML = `<div class="game-big">?</div><div class="game-hint">${mode === "player"
        ? "Приложение загадает число из диапазона, а вы будете его угадывать по подсказкам «больше» и «меньше»."
        : "Загадайте число из диапазона и никому не говорите. Приложение найдёт его по вашим подсказкам."}</div>`;
      renderKpis();
      renderLog();
    }

    function start() {
      const from = parseIntStrict(el("from").value), to = parseIntStrict(el("to").value);
      if (from === null || to === null) return toast("Границы должны быть целыми числами");
      if (from >= to) return toast("«От» должно быть меньше «До»");
      if (Math.abs(from) > RANGE_LIMIT || Math.abs(to) > RANGE_LIMIT) return toast("Границы — не больше миллиона по модулю");
      g = { from, to, lo: from, hi: to, secret: randInt(from, to), guess: null, attempts: 0, log: [] };
      if (mode === "player") renderPlayerStage(); else nextAppGuess();
      renderKpis();
      renderLog();
      revealStage(el("stage"));
    }

    // ---------- The app picks, the player guesses ----------
    function renderPlayerStage() {
      el("stage").innerHTML = `
        <div class="game-big" data-el="big">?</div>
        <div class="game-hint" data-el="hint" aria-live="polite">Я загадал число от ${g.from} до ${g.to}. Ваш вариант?</div>
        <form class="game-form field-grp" data-el="form">
          <input data-el="answer" ${g.from >= 0 ? 'inputmode="numeric"' : ""} autocomplete="off" aria-label="Ваш вариант" />
          <button class="solve-btn" type="submit">Проверить</button>
        </form>`;
      el("form").addEventListener("submit", (e) => { e.preventDefault(); playerGuess(); });
      el("answer").focus();
    }
    function playerGuess() {
      const val = parseIntStrict(el("answer").value);
      if (val === null) return toast("Введите целое число");
      if (val < g.from || val > g.to) return toast(`Число должно быть от ${g.from} до ${g.to}`);
      g.attempts++;
      if (val === g.secret) {
        g.lo = g.hi = val;
        g.log.push({ title: `${val} — угадали!`, body: "Это и есть загаданное число." });
        const isRecord = saveBest(`guess:${g.from}:${g.to}`, g.attempts, (a, b) => a < b);
        renderFinish(val, `Верно! ${attemptsText(g.attempts)}${isRecord ? " — новый рекорд!" : "."}`);
      } else {
        const more = g.secret > val;
        if (more) g.lo = Math.max(g.lo, val + 1); else g.hi = Math.min(g.hi, val - 1);
        g.log.push({ title: `${val} — мимо`, body: `Загаданное число ${more ? "больше" : "меньше"}. Ищите от ${g.lo} до ${g.hi}.` });
        el("big").textContent = more ? `> ${val}` : `< ${val}`;
        el("hint").textContent = `Моё число ${more ? "больше" : "меньше"}, чем ${val}.`;
        el("answer").value = "";
        el("answer").focus();
      }
      renderKpis();
      renderLog();
    }

    // ---------- The player picks, the app guesses (binary search) ----------
    function nextAppGuess() {
      g.guess = Math.floor((g.lo + g.hi) / 2);
      g.attempts++;
      el("stage").innerHTML = `
        <div class="game-big">${g.guess}</div>
        <div class="game-hint" aria-live="polite">Это ваше число? Если нет, то загаданное число…</div>
        <div class="game-answers">
          <button class="kp-btn" data-reply="less" type="button">◀ Меньше</button>
          <button class="solve-btn" data-reply="yes" type="button">Угадал!</button>
          <button class="kp-btn" data-reply="more" type="button">Больше ▶</button>
        </div>`;
      el("stage").querySelectorAll("[data-reply]").forEach((b) => b.addEventListener("click", () => appReply(b.dataset.reply)));
    }
    function appReply(reply) {
      if (reply === "yes") {
        g.lo = g.hi = g.guess;
        g.log.push({ title: `${g.guess} — угадано!`, body: "Вы подтвердили ответ." });
        renderFinish(g.guess, `Нашёл! ${attemptsText(g.attempts)}.`);
      } else {
        const more = reply === "more";
        if (more) g.lo = g.guess + 1; else g.hi = g.guess - 1;
        const empty = g.lo > g.hi;
        g.log.push({
          title: `${g.guess} — мимо`,
          body: `Ваше число ${more ? "больше" : "меньше"}. ${empty ? "Вариантов не осталось." : `Остались числа от ${g.lo} до ${g.hi}.`}`,
        });
        if (empty) renderFinish("🤔", "Подсказки противоречат друг другу: подходящих чисел не осталось. Проверьте ход игры и начните заново.", true);
        else nextAppGuess();
      }
      renderKpis();
      renderLog();
    }

    function renderFinish(big, text, isError = false) {
      el("stage").innerHTML = `
        <div class="game-big${isError ? "" : " game-win"}">${big}</div>
        <div class="answer-box${isError ? " game-error" : ""}" role="status">${text}</div>
        <button class="solve-btn" data-el="again" type="button">↻ &nbsp;Сыграть ещё</button>`;
      el("again").addEventListener("click", start);
    }

    el("modes").querySelectorAll(".chip-btn").forEach((b) => b.addEventListener("click", () => {
      if (b.dataset.mode === mode) return;
      mode = b.dataset.mode;
      setActiveChip(el("modes"), b);
      renderIdle();
    }));
    el("ranges").querySelectorAll(".chip-btn").forEach((b) => b.addEventListener("click", () => {
      el("from").value = "1";
      el("to").value = b.dataset.to;
      setActiveChip(el("ranges"), b);
      renderIdle();
    }));
    ["from", "to"].forEach((name) => {
      el(name).addEventListener("input", () => { setActiveChip(el("ranges"), null); renderIdle(); });
      el(name).addEventListener("keydown", (e) => { if (e.key === "Enter") start(); });
    });
    el("start").addEventListener("click", start);
    renderIdle();
    return () => {};
  }

  // ===================== Game 2. Quick math =====================
  // Every answer is a non-negative integer, so the phone's numeric keyboard is enough
  const GENERATORS = {
    add: (max) => { const a = randInt(2, max), b = randInt(2, max); return [`${a} + ${b}`, a + b]; },
    sub: (max) => { const a = randInt(2, max), b = randInt(2, max); return [`${Math.max(a, b)} − ${Math.min(a, b)}`, Math.abs(a - b)]; },
    mul: (maxA, maxB) => { const a = randInt(2, maxA), b = randInt(2, maxB); return [`${a} × ${b}`, a * b]; },
    div: (maxA, maxB) => { const a = randInt(2, maxA), b = randInt(2, maxB); return [`${a * b} ÷ ${b}`, a]; },
    sqr: (max) => { const a = randInt(4, max); return [`${a}²`, a * a]; },
    mix: () => { const a = randInt(3, 12), b = randInt(3, 12), c = randInt(2, 9); return pick([[`${a} × ${b} + ${c}`, a * b + c], [`${a} × ${b} − ${c}`, a * b - c]]); },
  };
  const LEVELS = {
    easy: { name: "Легко", hint: "сложение и вычитание до 20", make: () => pick([GENERATORS.add, GENERATORS.sub])(20) },
    medium: {
      name: "Средне", hint: "до 100 и таблица умножения",
      make: () => pick([() => GENERATORS.add(60), () => GENERATORS.sub(100), () => GENERATORS.mul(9, 9), () => GENERATORS.div(9, 9)])(),
    },
    hard: {
      name: "Сложно", hint: "двузначные, квадраты и смешанные примеры",
      make: () => pick([() => GENERATORS.mul(30, 9), () => GENERATORS.div(25, 9), () => GENERATORS.sqr(20), GENERATORS.mix, () => GENERATORS.add(400)])(),
    },
  };

  function mountSprint(root, { toast }) {
    const el = layout(root, {
      title: "Быстрый счёт", section: "Мини-игры", logTitle: "Разбор ответов",
      settings: `
        <div class="preset-row" data-el="levels">
          ${Object.entries(LEVELS).map(([k, l]) => `<button class="chip-btn${k === "medium" ? " active" : ""}" data-level="${k}" type="button">${l.name}</button>`).join("")}
        </div>
        <div class="muted game-note" data-el="note"></div>`,
    });

    let level = "medium";
    let timer = null;
    let g = null; // current round: { deadline, question, answer, right, wrong, streak, bestStreak, log }

    const secondsLeft = () => Math.max(0, (g.deadline - performance.now()) / 1000);
    function stopTimer() { clearInterval(timer); timer = null; }

    function renderKpis() {
      const best = loadBest()[`sprint:${level}`];
      el("kpis").innerHTML = kpiHtml([
        ["Верно", g ? g.right : "—", "mint"],
        ["Ошибки", g ? g.wrong : "—", "purple"],
        ["Лучшая серия", g ? g.bestStreak : "—", "blue"],
        ["Рекорд", best === undefined ? "—" : best, "amber"],
      ]);
    }
    function renderLog() {
      el("log").innerHTML = g && g.log.length
        ? g.log.map((r, i) => stepHtml(i + 1, `${r.question} = ${r.answer}`, r.ok ? "Верно ✓" : `Ваш ответ: ${r.given} ✗`)).reverse().join("")
        : `<span class="muted">Здесь появятся решённые примеры.</span>`;
    }
    function renderIdle() {
      stopTimer();
      g = null;
      el("note").textContent = `${LEVELS[level].name}: ${LEVELS[level].hint}.`;
      el("stage").innerHTML = `<div class="game-big">2 + 2</div><div class="game-hint">Решите как можно больше примеров за ${SPRINT_SECONDS} секунд. Ошибка не штрафуется, но обрывает серию.</div>`;
      renderKpis();
      renderLog();
    }

    function start() {
      stopTimer();
      g = { deadline: performance.now() + SPRINT_SECONDS * 1000, question: "", answer: 0, right: 0, wrong: 0, streak: 0, bestStreak: 0, log: [] };
      el("stage").innerHTML = `
        <div class="game-timer"><div class="game-timer-fill" data-el="fill"></div></div>
        <div class="muted" data-el="time"></div>
        <div class="game-big" data-el="question"></div>
        <div class="game-hint" data-el="hint" aria-live="polite">Введите ответ и нажмите Enter</div>
        <form class="game-form field-grp" data-el="form">
          <input data-el="answer" inputmode="numeric" autocomplete="off" aria-label="Ответ" />
          <button class="solve-btn" type="submit">Ответить</button>
        </form>`;
      el("form").addEventListener("submit", (e) => { e.preventDefault(); submit(); });
      nextQuestion();
      tick();
      timer = setInterval(tick, 100);
      renderKpis();
      renderLog();
      revealStage(el("stage"));
      el("answer").focus();
    }
    function nextQuestion() {
      const prev = g.question;
      do { [g.question, g.answer] = LEVELS[level].make(); } while (g.question === prev);
      el("question").textContent = g.question;
      el("answer").value = "";
    }
    function tick() {
      const left = secondsLeft();
      if (left <= 0) return finish();
      el("time").textContent = `Осталось ${Math.ceil(left)} с`;
      el("fill").style.width = `${(left / SPRINT_SECONDS) * 100}%`;
    }
    function submit() {
      if (secondsLeft() <= 0) return finish();
      const given = parseIntStrict(el("answer").value);
      if (given === null) return toast("Введите целое число");
      const ok = given === g.answer;
      if (ok) { g.right++; g.streak++; g.bestStreak = Math.max(g.bestStreak, g.streak); } else { g.wrong++; g.streak = 0; }
      g.log.push({ question: g.question, answer: g.answer, given, ok });
      el("hint").textContent = ok ? `Верно! Серия: ${g.streak}` : `Ошибка: ${g.question} = ${g.answer}`;
      nextQuestion();
      renderKpis();
      renderLog();
      el("answer").focus();
    }
    function finish() {
      stopTimer();
      const isRecord = g.right > 0 && saveBest(`sprint:${level}`, g.right, (a, b) => a > b);
      el("stage").innerHTML = `
        <div class="game-big game-win">${g.right}</div>
        <div class="answer-box" role="status">Время вышло! Верных ответов: ${g.right} из ${g.right + g.wrong}.${isRecord ? " Новый рекорд!" : ""}</div>
        <button class="solve-btn" data-el="again" type="button">↻ &nbsp;Сыграть ещё</button>`;
      el("again").addEventListener("click", start);
      renderKpis();
    }

    el("levels").querySelectorAll(".chip-btn").forEach((b) => b.addEventListener("click", () => {
      level = b.dataset.level;
      setActiveChip(el("levels"), b);
      renderIdle();
    }));
    el("start").addEventListener("click", start);
    renderIdle();
    return stopTimer;
  }

  // ===================== Public API =====================
  const LIST = [
    { id: "guess_number", short: "Угадай число", mount: mountGuess },
    { id: "quick_math", short: "Быстрый счёт", mount: mountSprint },
  ];
  let cleanup = null;

  function unmount() {
    if (cleanup) cleanup();
    cleanup = null;
  }
  function mount(id, root, opts) {
    unmount();
    cleanup = LIST.find((x) => x.id === id).mount(root, opts);
  }

  global.Games = { LIST, mount, unmount };
})(window);
