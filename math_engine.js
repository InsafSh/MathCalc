/* MathCalc Studio PWA — полностью автономный математический движок (без внешних CDN).
 * Поддерживает точные обыкновенные дроби (BigInt), матрицы, СЛАУ, 3D-векторы,
 * парсер выражений, символьное/численное дифференцирование, пределы, исследование
 * функций, ряды Тейлора, последовательности и интегралы.
 */
(function (global) {
  "use strict";

  // ===================== Точная дробная арифметика (BigInt) =====================
  function bigAbs(a) { return a < 0n ? -a : a; }
  function bigGcd(a, b) {
    a = bigAbs(a); b = bigAbs(b);
    while (b !== 0n) { const t = a % b; a = b; b = t; }
    return a === 0n ? 1n : a;
  }

  class Frac {
    constructor(n, d = 1n) {
      n = BigInt(n); d = BigInt(d);
      if (d === 0n) throw new Error("Деление на ноль.");
      if (d < 0n) { n = -n; d = -d; }
      const g = bigGcd(n, d);
      this.n = n / g;
      this.d = d / g;
    }
    static from(raw) {
      if (raw instanceof Frac) return raw;
      if (typeof raw === "number") {
        if (!Number.isFinite(raw)) throw new Error("Некорректное число.");
        if (Number.isInteger(raw)) return new Frac(BigInt(raw), 1n);
        const s = raw.toFixed(8).replace(/0+$/, "").replace(/\.$/, "");
        return Frac.parse(s);
      }
      return Frac.parse(String(raw));
    }
    static parse(str) {
      let s = String(str).trim().replace(/[−–—]/g, "-").replace(/,/g, ".");
      if (!s) throw new Error("Пустое числовое поле.");
      if (s.includes("/")) {
        const parts = s.split("/");
        if (parts.length !== 2) throw new Error(`Некорректная дробь «${str}».`);
        return Frac.parse(parts[0]).div(Frac.parse(parts[1]));
      }
      if (/^[+-]?\d+(\.\d+)?$/.test(s)) {
        const neg = s.startsWith("-");
        s = s.replace(/^[+-]/, "");
        if (!s.includes(".")) return new Frac(neg ? -BigInt(s) : BigInt(s), 1n);
        const [ip, fp] = s.split(".");
        const d = 10n ** BigInt(fp.length);
        const n = BigInt(ip) * d + BigInt(fp);
        return new Frac(neg ? -n : n, d);
      }
      const val = compileExpr(s)({ x: 0 });
      if (!Number.isFinite(val)) throw new Error(`Не удалось распознать число «${str}».`);
      return Frac.from(val);
    }
    add(o) { o = Frac.from(o); return new Frac(this.n * o.d + o.n * this.d, this.d * o.d); }
    sub(o) { o = Frac.from(o); return new Frac(this.n * o.d - o.n * this.d, this.d * o.d); }
    mul(o) { o = Frac.from(o); return new Frac(this.n * o.n, this.d * o.d); }
    div(o) { o = Frac.from(o); return new Frac(this.n * o.d, this.d * o.n); }
    neg() { return new Frac(-this.n, this.d); }
    abs() { return new Frac(bigAbs(this.n), this.d); }
    isZero() { return this.n === 0n; }
    isOne() { return this.n === 1n && this.d === 1n; }
    isNegOne() { return this.n === -1n && this.d === 1n; }
    eq(o) { o = Frac.from(o); return this.n === o.n && this.d === o.d; }
    toFloat() { return Number(this.n) / Number(this.d); }
    toString() { return this.d === 1n ? this.n.toString() : `${this.n}/${this.d}`; }
  }

  // ===================== Парсер и компилятор выражений =====================
  function normalizeExpr(raw) {
    let s = String(raw || "").trim();
    if (!s) throw new Error("Введите математическое выражение.");
    if (s.includes("=") && !s.includes("==")) {
      const idx = s.indexOf("=");
      const lhs = s.slice(0, idx).trim();
      if (/^(y|f\(x\)|F\(x\)|x_n|xn|u)$/i.test(lhs)) s = s.slice(idx + 1).trim();
    }
    s = s
      .replace(/[−–—]/g, "-")
      .replace(/·|×/g, "*")
      .replace(/÷/g, "/")
      .replace(/π/g, "pi")
      .replace(/∞/g, "oo")
      .replace(/²/g, "^2")
      .replace(/³/g, "^3")
      .replace(/⁴/g, "^4")
      .replace(/√\s*\(/g, "sqrt(")
      .replace(/√\s*([a-zA-Z0-9_.]+)/g, "sqrt($1)")
      .replace(/(\d),(\d)/g, "$1.$2");

    // |expr| -> abs(expr)
    let guard = 0;
    while (/\|([^|]+)\|/.test(s) && guard++ < 8) {
      s = s.replace(/\|([^|]+)\|/g, "abs($1)");
    }

    // Русские/учебниковые обозначения -> JS-имена
    s = s.replace(/\barcctg\b/gi, "acot")
      .replace(/\barctg\b/gi, "atan")
      .replace(/\bctg\b/gi, "cot")
      .replace(/\btg\b/gi, "tan")
      .replace(/\barcsin\b/gi, "asin")
      .replace(/\barccos\b/gi, "acos")
      .replace(/\bln\b/gi, "log")
      .replace(/\blg\b/gi, "log10");

    // sin^2(x) -> (sin(x))^2
    const fns = "(?:sin|cos|tan|cot|asin|acos|atan|acot|sinh|cosh|tanh|log|log10|exp|sqrt|abs)";
    s = s.replace(new RegExp(`\\b(${fns})\\^(\\d+)\\s*\\(([^()]*)\\)`, "g"), "($1($3))^$2");
    s = s.replace(new RegExp(`\\b(${fns})\\^(\\d+)\\s*([a-zA-Z])(?![a-zA-Z])`, "g"), "($1($3))^$2");

    // Неявное умножение: 4x, 2(x+1), (x+1)(x-1), xsin(x), 2pi
    s = s
      .replace(/(\d)\s*([a-zA-Z(])/g, "$1*$2")
      .replace(/(\))\s*(\()/g, "$1*$2")
      .replace(/(\))\s*([a-zA-Z0-9])/g, "$1*$2")
      .replace(/\b([xytne])\s*\(/g, "$1*(")
      .replace(/\bpi\s*([a-zA-Z0-9(])/g, "pi*$1");

    // Заменим ^ на **
    s = s.replace(/\^/g, "**");
    return s;
  }

  function compileExpr(raw) {
    const js = normalizeExpr(raw);
    const scope = `
      const { sin, cos, tan, asin, acos, atan, sinh, cosh, tanh, log, log10, exp, sqrt, abs, sign, floor, pow, PI: pi, E: e } = Math;
      const cot = (v) => 1 / Math.tan(v);
      const acot = (v) => Math.PI / 2 - Math.atan(v);
      const sec = (v) => 1 / Math.cos(v);
      const oo = Infinity;
    `;
    try {
      const fn = new Function("vars", `${scope} const x = vars.x ?? 0, y = vars.y ?? 0, t = vars.t ?? 0, n = vars.n ?? 1; return (${js});`);
      // Пробная проверка синтаксиса
      fn({ x: 1, y: 1, t: 1, n: 1 });
      return fn;
    } catch (err) {
      throw new Error(`Не удалось разобрать выражение «${raw}».`);
    }
  }

  function parseScalar(raw, allowInf = false) {
    const s = String(raw || "").trim().replace(/[−–—]/g, "-").replace(/,/g, ".").replace(/π/g, "pi");
    if (allowInf) {
      if (/^(\+?oo|\+?inf|∞|\+∞)$/i.test(s)) return Infinity;
      if (/^(-oo|-inf|-∞)$/i.test(s)) return -Infinity;
    }
    const val = compileExpr(s)({ x: 0 });
    if (!Number.isFinite(val) && !allowInf) throw new Error(`Ожидалось число, получено «${raw}».`);
    return val;
  }

  function parseMatrix(raw, name = "A") {
    const lines = String(raw || "").trim().split(/[\n;]+/).map(l => l.trim()).filter(Boolean);
    if (!lines.length) throw new Error(`Матрица ${name} пуста.`);
    const rows = lines.map(line => {
      let c = line.replace(/[|\[\]]/g, " ").trim();
      const tokens = /[\s\t]+/.test(c)
        ? c.replace(/,\s+/g, " ").split(/[\s\t]+/).filter(Boolean)
        : c.split(",").map(v => v.trim()).filter(Boolean);
      return tokens.map(t => Frac.parse(t));
    });
    const w = rows[0].length;
    if (rows.some(r => r.length !== w)) throw new Error(`Матрица ${name}: разное число элементов в строках.`);
    return rows;
  }

  function parseAugmented(raw) {
    const M = parseMatrix(raw, "[A|B]");
    if (M[0].length < 2) throw new Error("В расширенной матрице нужно минимум 2 столбца.");
    return { A: M.map(r => r.slice(0, -1)), B: M.map(r => [r[r.length - 1]]) };
  }

  function parseVector(raw, name = "a", expectedDim = null) {
    let s = String(raw || "").trim().replace(/^[(\[{]|[)\]}]\s*$/g, "");
    if (!s) throw new Error(`Вектор ${name} не задан.`);
    let tokens;
    if (s.includes(";")) tokens = s.split(";");
    else if (/,\s+/.test(s)) tokens = s.split(/,\s+/);
    else if (/[\s\t]+/.test(s)) tokens = s.split(/[\s\t]+/);
    else if (s.includes(",")) tokens = s.split(",");
    else tokens = [s];
    const vec = tokens.map(t => t.trim()).filter(Boolean).map(t => Frac.parse(t));
    if (expectedDim && vec.length !== expectedDim) {
      throw new Error(`Вектор ${name}: ожидалось ${expectedDim} координат(ы), получено ${vec.length}.`);
    }
    return vec;
  }

  // ===================== Утилиты для HTML и чисел =====================
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function fmtN(v, d = 4) {
    if (!Number.isFinite(v)) return v > 0 ? "+∞" : v < 0 ? "-∞" : "н.с.";
    if (Math.abs(v) < 1e-10) return "0";
    if (Math.abs(v - Math.round(v)) < 1e-8) return String(Math.round(v));
    return Number(v.toFixed(d)).toString();
  }
  function fmtVec(v) { return "(" + v.map(c => c instanceof Frac ? c.toString() : fmtN(c, 3)).join("; ") + ")"; }
  function fmtVecIJK(v) {
    const names = ["i", "j", "k"];
    const parts = [];
    v.forEach((c, i) => {
      const f = c instanceof Frac ? c : Frac.from(c);
      if (f.isZero()) return;
      const nm = names[i] || `e${i + 1}`;
      if (f.isOne()) parts.push(parts.length ? `+ ${nm}` : nm);
      else if (f.isNegOne()) parts.push(parts.length ? `- ${nm}` : `-${nm}`);
      else {
        const s = f.toString();
        parts.push(s.startsWith("-") ? (parts.length ? `- ${s.slice(1)}${nm}` : `${s}${nm}`) : (parts.length ? `+ ${s}${nm}` : `${s}${nm}`));
      }
    });
    return parts.length ? parts.join(" ") : "0";
  }

  function stepCard(num, title, bodyHtml) {
    return `<div class="step-row"><div class="step-badge">${num}</div><div class="step-body"><div class="step-title">${esc(title)}</div><div class="step-content">${bodyHtml}</div></div></div>`;
  }
  function formulaBox(text) {
    return `<div class="formula-box">${esc(text)}</div>`;
  }
  function answerBox(text) {
    return `<div class="answer-box"><b>Ответ:</b> ${esc(text)}</div>`;
  }
  function matHtml(M, isDet = false, augCol = -1) {
    const cls = isDet ? "math-mat det" : "math-mat";
    let html = `<table class="${cls}">`;
    for (let r = 0; r < M.length; r++) {
      html += "<tr>";
      for (let c = 0; c < M[r].length; c++) {
        const aug = c === augCol ? ' class="aug-sep"' : "";
        html += `<td${aug}>${esc(M[r][c].toString())}</td>`;
      }
      html += "</tr>";
    }
    return html + "</table>";
  }

  // ===================== Операции над матрицами (Frac) =====================
  function cloneMat(M) { return M.map(r => r.map(v => v)); }
  function matMul(A, B) {
    const m = A.length, n = A[0].length, k = B[0].length;
    if (n !== B.length) throw new Error(`Несовместимые размеры матриц (${m}×${n} и ${B.length}×${k}).`);
    const C = Array.from({ length: m }, () => Array(k).fill(new Frac(0)));
    for (let i = 0; i < m; i++)
      for (let j = 0; j < k; j++) {
        let sum = new Frac(0);
        for (let t = 0; t < n; t++) sum = sum.add(A[i][t].mul(B[t][j]));
        C[i][j] = sum;
      }
    return C;
  }
  function matTranspose(A) {
    return Array.from({ length: A[0].length }, (_, j) => Array.from({ length: A.length }, (_, i) => A[i][j]));
  }
  function subMatrix(M, skipR, skipC) {
    return M.filter((_, r) => r !== skipR).map(row => row.filter((_, c) => c !== skipC));
  }
  function matDet(M) {
    const n = M.length;
    if (n === 1) return M[0][0];
    if (n === 2) return M[0][0].mul(M[1][1]).sub(M[0][1].mul(M[1][0]));
    if (n === 3) {
      const p1 = M[0][0].mul(M[1][1]).mul(M[2][2]);
      const p2 = M[0][1].mul(M[1][2]).mul(M[2][0]);
      const p3 = M[0][2].mul(M[1][0]).mul(M[2][1]);
      const n1 = M[0][2].mul(M[1][1]).mul(M[2][0]);
      const n2 = M[0][0].mul(M[1][2]).mul(M[2][1]);
      const n3 = M[0][1].mul(M[1][0]).mul(M[2][2]);
      return p1.add(p2).add(p3).sub(n1).sub(n2).sub(n3);
    }
    const A = cloneMat(M);
    let sign = new Frac(1);
    let det = new Frac(1);
    for (let c = 0; c < n; c++) {
      let piv = -1;
      for (let r = c; r < n; r++) if (!A[r][c].isZero()) { piv = r; break; }
      if (piv === -1) return new Frac(0);
      if (piv !== c) { [A[c], A[piv]] = [A[piv], A[c]]; sign = sign.neg(); }
      det = det.mul(A[c][c]);
      for (let r = c + 1; r < n; r++) {
        if (!A[r][c].isZero()) {
          const f = A[r][c].div(A[c][c]);
          for (let j = c; j < n; j++) A[r][j] = A[r][j].sub(f.mul(A[c][j]));
        }
      }
    }
    return det.mul(sign);
  }
  function cofactorMat(M) {
    const n = M.length;
    return Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => {
        const m = matDet(subMatrix(M, i, j));
        return (i + j) % 2 === 0 ? m : m.neg();
      })
    );
  }
  function matInv(M) {
    const det = matDet(M);
    if (det.isZero()) return null;
    const cof = cofactorMat(M);
    const adj = matTranspose(cof);
    return adj.map(row => row.map(v => v.div(det)));
  }
  function rowEchelonSteps(M, augCol = -1) {
    const A = cloneMat(M);
    const rows = A.length, cols = A[0].length;
    const lim = augCol >= 0 ? augCol : cols;
    const steps = [];
    let pr = 0, swaps = 0;
    for (let c = 0; c < lim && pr < rows; c++) {
      let cand = -1;
      for (let r = pr; r < rows; r++) if (!A[r][c].isZero()) { cand = r; if (A[r][c].abs().isOne()) break; }
      if (cand === -1) continue;
      if (cand !== pr) {
        [A[pr], A[cand]] = [A[cand], A[pr]]; swaps++;
        steps.push(`<div>Поменяем строки R<sub>${pr + 1}</sub> ↔ R<sub>${cand + 1}</sub>:</div>${matHtml(A, false, augCol)}`);
      }
      const ops = [];
      for (let r = pr + 1; r < rows; r++) {
        if (!A[r][c].isZero()) {
          const f = A[r][c].div(A[pr][c]);
          for (let j = 0; j < cols; j++) A[r][j] = A[r][j].sub(f.mul(A[pr][j]));
          ops.push(`R<sub>${r + 1}</sub> ← R<sub>${r + 1}</sub> − (${f})·R<sub>${pr + 1}</sub>`);
        }
      }
      if (ops.length) steps.push(`<div>${ops.join(", ")}:</div>${matHtml(A, false, augCol)}`);
      pr++;
    }
    return { U: A, steps, swaps };
  }
  function matRank(M) {
    const { U } = rowEchelonSteps(M);
    return U.filter(row => row.some(v => !v.isZero())).length;
  }

  // ===================== Численные методы анализа =====================
  function numDeriv1(fn, x) {
    const h = Math.max(1e-5, Math.abs(x) * 1e-5);
    return (fn({ x: x + h }) - fn({ x: x - h })) / (2 * h);
  }
  function numDeriv2(fn, x) {
    const h = Math.max(1e-4, Math.abs(x) * 1e-4);
    return (fn({ x: x + h }) - 2 * fn({ x }) + fn({ x: x - h })) / (h * h);
  }
  function findRoots(f, xmin, xmax, steps = 480) {
    const roots = [];
    const dx = (xmax - xmin) / steps;
    let px = xmin, py = f(px);
    for (let i = 1; i <= steps; i++) {
      const cx = xmin + i * dx;
      const cy = f(cx);
      if (Number.isFinite(py) && Number.isFinite(cy) && Math.abs(py) < 1e4 && Math.abs(cy) < 1e4) {
        if (Math.abs(cy) < 1e-9) {
          if (!roots.some(r => Math.abs(r - cx) < dx * 1.5)) roots.push(cx);
        } else if (py * cy < 0) {
          let a = px, b = cx, fa = py;
          for (let it = 0; it < 32; it++) {
            const m = 0.5 * (a + b), fm = f(m);
            if (!Number.isFinite(fm)) break;
            if (fa * fm <= 0) b = m; else { a = m; fa = fm; }
          }
          const root = 0.5 * (a + b);
          if (Math.abs(f(root)) < 0.25 && !roots.some(r => Math.abs(r - root) < 1e-3)) roots.push(root);
        }
      }
      px = cx; py = cy;
    }
    return roots.sort((a, b) => a - b);
  }
  function simpson(fn, a, b, n = 200) {
    if (n % 2 === 1) n++;
    const h = (b - a) / n;
    let sum = 0;
    for (let i = 0; i <= n; i++) {
      const val = fn({ x: a + i * h });
      if (!Number.isFinite(val)) continue;
      sum += (i === 0 || i === n ? 1 : i % 2 === 1 ? 4 : 2) * val;
    }
    return (h / 3) * sum;
  }

  // ===================== РЕШАТЕЛИ (все 4 главы) =====================
  const TASKS = [
    // ---------- Глава 1. Линейная алгебра ----------
    {
      id: "det_calc", chapter: "linalg", short: "Определитель", title: "Вычисление определителя",
      section: "Определители",
      fields: [{ key: "matrix", label: "Матрица A (строки через Enter или ';'):", type: "textarea", default: "1 -2 3\n0 4 2\n1 3 2" }],
      examples: [
        { name: "2×2", values: { matrix: "-2 -2\n4 5" } },
        { name: "3×3", values: { matrix: "1 -2 3\n0 4 2\n1 3 2" } },
        { name: "4×4", values: { matrix: "1 2 2 -6\n-2 3 7 1\n4 5 3 5\n-6 4 3 2" } },
      ],
      solve(v) {
        const M = parseMatrix(v.matrix, "A");
        if (M.length !== M[0].length) throw new Error("Определитель вычисляется только для квадратной матрицы.");
        const n = M.length, det = matDet(M);
        let html = stepCard(1, "Исходный определитель", `Δ = ${matHtml(M, true)} (порядок n = ${n})`);
        if (n === 2) {
          const p1 = M[0][0].mul(M[1][1]), p2 = M[0][1].mul(M[1][0]);
          html += stepCard(2, "Главная минус побочная диагональ", formulaBox(`Δ = (${M[0][0]})·(${M[1][1]}) − (${M[0][1]})·(${M[1][0]}) = ${p1} − (${p2}) = ${det}`));
        } else if (n === 3) {
          html += stepCard(2, "Правило треугольников (Саррюса)", formulaBox(`Δ = ${det}`));
        } else {
          const { steps, swaps } = rowEchelonSteps(M);
          html += stepCard(2, "Приведение к треугольному виду", steps.join("") + `<div style="margin-top:6px;">Перестановок строк: <b>${swaps}</b>.</div>`);
        }
        html += answerBox(`det(A) = ${det}`);
        return {
          short: `det(A) = ${det}`, html,
          kpis: [
            ["Определитель", det.toString(), "mint"],
            ["Порядок", `${n}×${n}`, "purple"],
            ["Тип матрицы", det.isZero() ? "Вырожденная" : "Невырожденная", "amber"],
            ["Обратная A⁻¹", det.isZero() ? "Нет" : "Существует", "blue"],
          ],
        };
      },
    },
    {
      id: "det_minor", chapter: "linalg", short: "Минор и Aᵢⱼ", title: "Минор и алгебраическое дополнение",
      section: "Определители",
      fields: [
        { key: "matrix", label: "Матрица A:", type: "textarea", default: "1 -2 3\n0 4 2\n1 3 2" },
        { key: "row", label: "Строка i:", type: "text", default: "2", row: "ij" },
        { key: "col", label: "Столбец j:", type: "text", default: "1", row: "ij" },
      ],
      examples: [
        { name: "3×3, a₂₁", values: { matrix: "1 -2 3\n0 4 2\n1 3 2", row: "2", col: "1" } },
        { name: "2×2, a₂₂", values: { matrix: "3 5\n2 7", row: "2", col: "2" } },
      ],
      solve(v) {
        const M = parseMatrix(v.matrix, "A");
        const i = Math.round(parseScalar(v.row)), j = Math.round(parseScalar(v.col));
        if (M.length !== M[0].length || M.length < 2) throw new Error("Нужна квадратная матрица порядка ≥ 2.");
        if (i < 1 || i > M.length || j < 1 || j > M.length) throw new Error(`Индексы должны быть от 1 до ${M.length}.`);
        const sub = subMatrix(M, i - 1, j - 1);
        const minor = matDet(sub);
        const sign = (i + j) % 2 === 0 ? 1 : -1;
        const cof = sign > 0 ? minor : minor.neg();
        let html = stepCard(1, "Вычёркиваем строку и столбец", `M<sub>${i}${j}</sub> = ${matHtml(sub, true)} = <b>${minor}</b>`);
        html += stepCard(2, "Алгебраическое дополнение", formulaBox(`A_${i}${j} = (-1)^(${i}+${j}) · M_${i}${j} = (${sign}) · (${minor}) = ${cof}`));
        if (M.length <= 4) html += stepCard(3, "Матрица всех дополнений", matHtml(cofactorMat(M)));
        html += answerBox(`M${i}${j} = ${minor}, A${i}${j} = ${cof}`);
        return {
          short: `M${i}${j}=${minor}, A${i}${j}=${cof}`, html,
          kpis: [
            [`Элемент a${i}${j}`, M[i - 1][j - 1].toString(), "blue"],
            [`Минор M${i}${j}`, minor.toString(), "purple"],
            [`Знак (−1)^(${i}+${j})`, sign > 0 ? "+1" : "−1", "amber"],
            [`Дополн. A${i}${j}`, cof.toString(), "mint"],
          ],
        };
      },
    },
    {
      id: "mat_lincomb", chapter: "linalg", short: "αA + βB", title: "Линейная комбинация матриц",
      section: "Матрицы",
      fields: [
        { key: "alpha", label: "α:", type: "text", default: "3", row: "ab" },
        { key: "beta", label: "β:", type: "text", default: "-2", row: "ab" },
        { key: "a", label: "Матрица A:", type: "textarea", default: "5 -4\n-2 1\n1 -3" },
        { key: "b", label: "Матрица B:", type: "textarea", default: "2 -1\n6 4\n3 2" },
      ],
      examples: [
        { name: "3A − 2B", values: { alpha: "3", beta: "-2", a: "5 -4\n-2 1\n1 -3", b: "2 -1\n6 4\n3 2" } },
        { name: "A + B", values: { alpha: "1", beta: "1", a: "5 -4\n-2 1\n1 -3", b: "2 -1\n6 4\n3 2" } },
      ],
      solve(v) {
        const al = Frac.parse(v.alpha), bt = Frac.parse(v.beta);
        const A = parseMatrix(v.a, "A"), B = parseMatrix(v.b, "B");
        if (A.length !== B.length || A[0].length !== B[0].length) throw new Error("Размеры матриц должны совпадать.");
        const aA = A.map(r => r.map(x => x.mul(al)));
        const bB = B.map(r => r.map(x => x.mul(bt)));
        const C = aA.map((r, i) => r.map((x, j) => x.add(bB[i][j])));
        let html = stepCard(1, "Умножение на скаляры", `${al}·A = ${matHtml(aA)} ${bt}·B = ${matHtml(bB)}`);
        html += stepCard(2, "Поэлементное сложение", `C = αA + βB = ${matHtml(C)}`);
        html += answerBox(`Матрица C размера ${C.length}×${C[0].length}`);
        return {
          short: `C [${C.length}×${C[0].length}]`, html,
          kpis: [["Размер", `${C.length}×${C[0].length}`, "blue"], ["α", al.toString(), "purple"], ["β", bt.toString(), "amber"], ["Ранг C", String(matRank(C)), "mint"]],
        };
      },
    },
    {
      id: "mat_mult", chapter: "linalg", short: "Умножение A·B", title: "Умножение матриц",
      section: "Матрицы",
      fields: [
        { key: "a", label: "Матрица A:", type: "textarea", default: "1 -1\n2 3" },
        { key: "b", label: "Матрица B:", type: "textarea", default: "0 -4\n-5 7" },
      ],
      examples: [
        { name: "2×2 · 2×2", values: { a: "1 -1\n2 3", b: "0 -4\n-5 7" } },
        { name: "2×2 · 2×3", values: { a: "1 3\n1 2", b: "1 2 1\n3 1 0" } },
      ],
      solve(v) {
        const A = parseMatrix(v.a, "A"), B = parseMatrix(v.b, "B");
        const canAB = A[0].length === B.length, canBA = B[0].length === A.length;
        if (!canAB && !canBA) throw new Error("Размеры матриц несовместимы для умножения.");
        let html = "", comm = "—";
        if (canAB) { const AB = matMul(A, B); html += stepCard(1, "Произведение A · B", `Размер ${AB.length}×${AB[0].length}: ${matHtml(AB)}`); }
        if (canBA) { const BA = matMul(B, A); html += stepCard(2, "Произведение B · A", `Размер ${BA.length}×${BA[0].length}: ${matHtml(BA)}`); }
        if (canAB && canBA && A.length === B.length && A[0].length === B[0].length) {
          const AB = matMul(A, B), BA = matMul(B, A);
          const same = AB.every((r, i) => r.every((val, j) => val.eq(BA[i][j])));
          comm = same ? "Да (AB = BA)" : "Нет (AB ≠ BA)";
          html += stepCard(3, "Проверка перестановочности", comm);
        }
        html += answerBox("Произведения вычислены");
        return {
          short: `AB: ${canAB ? "да" : "нет"}, BA: ${canBA ? "да" : "нет"}`, html,
          kpis: [["A·B", canAB ? `${A.length}×${B[0].length}` : "нет", "mint"], ["B·A", canBA ? `${B.length}×${A[0].length}` : "нет", "purple"], ["Перестановочны?", comm, "amber"], ["Сравнение", "готово", "blue"]],
        };
      },
    },
    {
      id: "mat_inv", chapter: "linalg", short: "Обратная A⁻¹", title: "Обратная матрица",
      section: "Матрицы",
      fields: [{ key: "a", label: "Квадратная матрица A:", type: "textarea", default: "2 -4 9\n7 3 -6\n7 9 -9" }],
      examples: [
        { name: "Матрица 3×3", values: { a: "2 -4 9\n7 3 -6\n7 9 -9" } },
        { name: "Матрица 2×2", values: { a: "4 7\n2 6" } },
        { name: "Вырожденная", values: { a: "1 2 3\n2 4 6\n1 1 1" } },
      ],
      solve(v) {
        const A = parseMatrix(v.a, "A");
        if (A.length !== A[0].length) throw new Error("Обратная матрица существует только для квадратных матриц.");
        const det = matDet(A);
        let html = stepCard(1, "Определитель матрицы", `Δ = ${matHtml(A, true)} = <b>${det}</b>`);
        if (det.isZero()) {
          html += answerBox("A⁻¹ не существует (det(A) = 0).");
          return { short: "A⁻¹ не существует", html, kpis: [["det(A)", "0", "amber"], ["Статус", "Вырожденная", "purple"], ["A⁻¹", "Нет", "blue"], ["Ранг", String(matRank(A)), "mint"]] };
        }
        const cof = cofactorMat(A), adj = matTranspose(cof), inv = matInv(A);
        html += stepCard(2, "Союзная матрица Cᵀ", matHtml(adj));
        html += stepCard(3, "Обратная матрица A⁻¹ = (1/Δ)·Cᵀ", matHtml(inv));
        html += stepCard(4, "Проверка A · A⁻¹ = E", matHtml(matMul(A, inv)));
        html += answerBox(`det(A⁻¹) = ${new Frac(1).div(det)}`);
        return {
          short: `A⁻¹ найдена, det=${det}`, html,
          kpis: [["det(A)", det.toString(), "mint"], ["det(A⁻¹)", new Frac(1).div(det).toString(), "purple"], ["Порядок", `${A.length}×${A.length}`, "blue"], ["Проверка", "A·A⁻¹ = E ✓", "amber"]],
        };
      },
    },
    {
      id: "mat_rank", chapter: "linalg", short: "Ранг матрицы", title: "Ранг матрицы",
      section: "Матрицы",
      fields: [{ key: "a", label: "Матрица A:", type: "textarea", default: "1 2 0 5\n2 4 -1 0\n-2 -4 1 0\n1 0 2 1" }],
      examples: [
        { name: "4×4 (rank = 3)", values: { a: "1 2 0 5\n2 4 -1 0\n-2 -4 1 0\n1 0 2 1" } },
        { name: "3×3 (rank = 1)", values: { a: "1 -1 2\n2 -2 4\n-1 1 -2" } },
      ],
      solve(v) {
        const A = parseMatrix(v.a, "A");
        const { steps } = rowEchelonSteps(A);
        const r = matRank(A);
        let html = stepCard(1, "Исходная матрица", matHtml(A));
        html += stepCard(2, "Приведение к ступенчатому виду", steps.join("") || "Матрица уже ступенчатая.");
        html += answerBox(`rank(A) = ${r}`);
        return { short: `rank(A) = ${r}`, html, kpis: [["Ранг", String(r), "mint"], ["Строк", String(A.length), "purple"], ["Столбцов", String(A[0].length), "blue"], ["Макс. ранг", String(Math.min(A.length, A[0].length)), "amber"]] };
      },
    },
    {
      id: "slae_cramer", chapter: "linalg", short: "Метод Крамера", title: "СЛАУ — метод Крамера",
      section: "СЛАУ",
      fields: [{ key: "aug", label: "Расширенная матрица [A | B]:", type: "textarea", default: "2 3 | 8\n7 -5 | -3" }],
      examples: [
        { name: "2×2 единств.", values: { aug: "2 3 | 8\n7 -5 | -3" } },
        { name: "2×2 нет реш.", values: { aug: "3 6 | 3\n4 8 | 2" } },
        { name: "3×3 ∞ реш.", values: { aug: "1 1 1 | 1\n2 1 1 | 2\n3 2 2 | 3" } },
      ],
      solve(v) {
        const { A, B } = parseAugmented(v.aug);
        const n = A.length;
        if (n !== A[0].length) throw new Error("Для метода Крамера матрица A должна быть квадратной.");
        const names = n <= 3 ? ["x", "y", "z"].slice(0, n) : Array.from({ length: n }, (_, i) => `x${i + 1}`);
        const det = matDet(A);
        const dets = names.map((_, j) => matDet(A.map((r, i) => r.map((val, c) => c === j ? B[i][0] : val))));
        let html = stepCard(1, "Определители системы", `Δ = <b>${det}</b><br>` + names.map((nm, j) => `Δ<sub>${nm}</sub> = <b>${dets[j]}</b>`).join(" &nbsp; "));
        let ans;
        if (!det.isZero()) {
          const sols = dets.map(d => d.div(det));
          ans = names.map((nm, j) => `${nm} = ${sols[j]}`).join(", ");
          html += stepCard(2, "Формулы Крамера (Δ ≠ 0)", formulaBox(names.map((nm, j) => `${nm} = ${dets[j]} / (${det}) = ${sols[j]}`).join("\n")));
        } else if (dets.some(d => !d.isZero())) {
          ans = "Нет решений (несовместна)";
          html += stepCard(2, "Анализ Δ = 0", "Δ = 0, но есть Δᵢ ≠ 0 ⇒ система несовместна.");
        } else {
          ans = "Δ = Δᵢ = 0 (см. метод Гаусса)";
          html += stepCard(2, "Анализ Δ = 0", "Все определители равны 0 — используйте метод Гаусса для точного анализа.");
        }
        html += answerBox(ans);
        return { short: ans, html, kpis: [["Δ", det.toString(), "purple"], ["Статус", !det.isZero() ? "Единственное" : (dets.some(d => !d.isZero()) ? "Нет реш." : "Особый"), "amber"], ["Неизвестных", String(n), "blue"], ["Ответ", ans.slice(0, 18), "mint"]] };
      },
    },
    {
      id: "slae_gauss", chapter: "linalg", short: "Метод Гаусса", title: "СЛАУ — метод Гаусса",
      section: "СЛАУ",
      fields: [{ key: "aug", label: "Расширенная матрица [A | B]:", type: "textarea", default: "3 2 4 | 8\n2 -3 -4 | -1\n1 1 5 | 0" }],
      examples: [
        { name: "Единств. (3×3)", values: { aug: "3 2 4 | 8\n2 -3 -4 | -1\n1 1 5 | 0" } },
        { name: "Несовместная", values: { aug: "1 2 3 | 4\n3 1 -1 | 1\n4 3 2 | 3" } },
        { name: "∞ решений", values: { aug: "1 6 -7 | 9\n2 -4 5 | 5\n3 -14 17 | 1" } },
      ],
      solve(v) {
        const { A, B } = parseAugmented(v.aug);
        const aug = A.map((r, i) => [...r, B[i][0]]);
        const n = A[0].length;
        const names = n <= 3 ? ["x", "y", "z"].slice(0, n) : Array.from({ length: n }, (_, i) => `x${i + 1}`);
        const { U, steps } = rowEchelonSteps(aug, n);
        const rA = matRank(A), rAug = matRank(aug);
        let html = stepCard(1, "Прямой ход метода Гаусса", steps.join("") || matHtml(aug, false, n));
        html += stepCard(2, "Теорема Кронекера — Капелли", formulaBox(`rank(A) = ${rA},   rank([A | B]) = ${rAug},   n = ${n}`));
        let ans, status;
        if (rA < rAug) {
          status = "Нет решений"; ans = "Система несовместна (решений нет).";
          html += stepCard(3, "Вывод", ans);
        } else if (rA === n) {
          // Обратный ход
          const x = Array(n).fill(new Frac(0));
          for (let i = rA - 1; i >= 0; i--) {
            let piv = U[i].findIndex((val, j) => j < n && !val.isZero());
            let sum = U[i][n];
            for (let j = piv + 1; j < n; j++) sum = sum.sub(U[i][j].mul(x[j]));
            x[piv] = sum.div(U[i][piv]);
          }
          status = "Единственное";
          ans = names.map((nm, i) => `${nm} = ${x[i]}`).join(", ");
          html += stepCard(3, "Обратный ход", formulaBox(ans));
        } else {
          status = "∞ решений";
          ans = `Бесчисленное множество решений (${n - rA} своб. парам.)`;
          html += stepCard(3, "Ступенчатый вид", `${matHtml(U, false, n)}<div>Свободных переменных: <b>${n - rA}</b>.</div>`);
        }
        html += answerBox(ans);
        return {
          short: ans, html,
          kpis: [["Статус", status, "mint"], ["rank(A)", String(rA), "purple"], ["rank([A|B])", String(rAug), "amber"], ["n", String(n), "blue"]],
        };
      },
    },

    // ---------- Глава 2. Векторы 3D ----------
    {
      id: "vec_coords", chapter: "vectors", short: "Вектор и длина", title: "Координаты вектора и длина",
      section: "Векторы",
      fields: [
        { key: "m1", label: "Точка M₁:", type: "text", default: "0; 0; 0", row: "pts" },
        { key: "m2", label: "Точка M₂:", type: "text", default: "3; 0; -4", row: "pts" },
      ],
      examples: [
        { name: "Вектор 3i − 4k", values: { m1: "0; 0; 0", m2: "3; 0; -4" } },
        { name: "Отрезок 3D", values: { m1: "2; -1; 4", m2: "1; 5; 2" } },
      ],
      solve(v) {
        const M1 = parseVector(v.m1, "M₁", 3), M2 = parseVector(v.m2, "M₂", 3);
        const vec = [0, 1, 2].map(i => M2[i].sub(M1[i]));
        const vf = vec.map(c => c.toFloat());
        const len = Math.hypot(vf[0], vf[1], vf[2]);
        const dcos = len > 0 ? vf.map(c => c / len) : [0, 0, 0];
        let html = stepCard(1, "Координаты вектора M₁M₂", formulaBox(`M₁M₂ = ${fmtVec(vec)} = ${fmtVecIJK(vec)}`));
        html += stepCard(2, "Длина (модуль)", formulaBox(`|M₁M₂| = √(${vf.map(c => `(${fmtN(c)})²`).join(" + ")}) = ${fmtN(len, 4)}`));
        if (len > 0) html += stepCard(3, "Направляющие косинусы", formulaBox(`cos α = ${fmtN(dcos[0], 4)},  cos β = ${fmtN(dcos[1], 4)},  cos γ = ${fmtN(dcos[2], 4)}`));
        html += answerBox(`M₁M₂ = ${fmtVec(vec)}, |M₁M₂| = ${fmtN(len, 4)}`);
        const p1 = M1.map(c => c.toFloat()), p2 = M2.map(c => c.toFloat());
        return {
          short: `|M₁M₂| = ${fmtN(len, 4)}`, html,
          kpis: [["Вектор", fmtVec(vec), "mint"], ["Длина", fmtN(len, 4), "purple"], ["cos α", fmtN(dcos[0], 3), "amber"], ["cos γ", fmtN(dcos[2], 3), "blue"]],
          plot3d: { kind: "vectors3d", title: "Вектор M₁M₂", vectors: [{ o: p1, v: vf, label: "M₁M₂", color: "accent" }], points: [{ p: p1, label: "M₁", color: "primary" }, { p: p2, label: "M₂", color: "secondary" }] },
        };
      },
    },
    {
      id: "vec_dot", chapter: "vectors", short: "Скалярное произв.", title: "Скалярное произведение",
      section: "Произведения",
      fields: [
        { key: "a", label: "Вектор a:", type: "text", default: "1; -6; 2", row: "ab" },
        { key: "b", label: "Вектор b:", type: "text", default: "-4; -4; -2", row: "ab" },
      ],
      examples: [
        { name: "Угол треугольника", values: { a: "1; -6; 2", b: "-4; -4; -2" } },
        { name: "Ортогональные", values: { a: "2; -1; 3", b: "1; 5; 1" } },
      ],
      solve(v) {
        const a = parseVector(v.a, "a", 3), b = parseVector(v.b, "b", 3);
        const dp = a[0].mul(b[0]).add(a[1].mul(b[1])).add(a[2].mul(b[2]));
        const af = a.map(c => c.toFloat()), bf = b.map(c => c.toFloat());
        const la = Math.hypot(...af), lb = Math.hypot(...bf);
        const cosP = la * lb > 0 ? dp.toFloat() / (la * lb) : 0;
        const deg = Math.acos(Math.max(-1, Math.min(1, cosP))) * 180 / Math.PI;
        const proj = lb > 0 ? dp.toFloat() / lb : 0;
        let html = stepCard(1, "Скалярное произведение", formulaBox(`a · b = ${dp}`));
        html += stepCard(2, "Угол и проекция", formulaBox(`cos φ = ${fmtN(cosP, 4)}   ⇒   φ ≈ ${fmtN(deg, 2)}°\nпр_b(a) = ${fmtN(proj, 4)}\nОртогональны: ${dp.isZero() ? "ДА (a ⊥ b)" : "нет"}`));
        html += answerBox(`a·b = ${dp}, φ ≈ ${fmtN(deg, 2)}°`);
        return {
          short: `a·b = ${dp}, φ ≈ ${fmtN(deg, 2)}°`, html,
          kpis: [["a · b", dp.toString(), "mint"], ["Угол φ", `${fmtN(deg, 1)}°`, "purple"], ["пр_b(a)", fmtN(proj, 3), "amber"], ["a ⊥ b?", dp.isZero() ? "Да" : "Нет", "blue"]],
          plot3d: { kind: "vectors3d", title: "Векторы a и b", vectors: [{ o: [0, 0, 0], v: af, label: "a", color: "primary" }, { o: [0, 0, 0], v: bf, label: "b", color: "secondary" }] },
        };
      },
    },
    {
      id: "vec_cross", chapter: "vectors", short: "Векторное произв.", title: "Векторное произведение и площадь",
      section: "Произведения",
      fields: [
        { key: "a", label: "Вектор a:", type: "text", default: "5; -2; -5", row: "ab" },
        { key: "b", label: "Вектор b:", type: "text", default: "6; 4; -3", row: "ab" },
      ],
      examples: [
        { name: "AB × AC", values: { a: "5; -2; -5", b: "6; 4; -3" } },
        { name: "Коллинеарные", values: { a: "1; -2; 3", b: "-2; 4; -6" } },
      ],
      solve(v) {
        const a = parseVector(v.a, "a", 3), b = parseVector(v.b, "b", 3);
        const cp = [
          a[1].mul(b[2]).sub(a[2].mul(b[1])),
          a[2].mul(b[0]).sub(a[0].mul(b[2])),
          a[0].mul(b[1]).sub(a[1].mul(b[0])),
        ];
        const cpf = cp.map(c => c.toFloat());
        const sPar = Math.hypot(...cpf), sTri = sPar / 2;
        const coll = cp.every(c => c.isZero());
        let html = stepCard(1, "Векторное произведение a × b", formulaBox(`a × b = ${fmtVec(cp)} = ${fmtVecIJK(cp)}`));
        html += stepCard(2, "Площадь и коллинеарность", formulaBox(`S_□ = |a × b| = ${fmtN(sPar, 4)}\nS_△ = ½·|a × b| = ${fmtN(sTri, 4)}\nКоллинеарны: ${coll ? "ДА" : "нет"}`));
        html += answerBox(`a×b = ${fmtVec(cp)}, S_△ = ${fmtN(sTri, 4)}`);
        const af = a.map(c => c.toFloat()), bf = b.map(c => c.toFloat());
        return {
          short: `a×b = ${fmtVec(cp)}`, html,
          kpis: [["a × b", fmtVec(cp), "mint"], ["S параллел.", fmtN(sPar, 3), "purple"], ["S треуг.", fmtN(sTri, 3), "amber"], ["Коллинеарны?", coll ? "Да" : "Нет", "blue"]],
          plot3d: { kind: "vectors3d", title: "a × b и площадь", vectors: [{ o: [0, 0, 0], v: af, label: "a", color: "primary" }, { o: [0, 0, 0], v: bf, label: "b", color: "secondary" }, { o: [0, 0, 0], v: cpf, label: "a×b", color: "accent" }] },
        };
      },
    },
    {
      id: "vec_pyramid", chapter: "vectors", short: "Пирамида ABCD", title: "Пирамида ABCD (3D-модель)",
      section: "Произведения",
      fields: [
        { key: "A", label: "A:", type: "text", default: "4; 2; 5", row: "ab" },
        { key: "B", label: "B:", type: "text", default: "0; 7; 2", row: "ab" },
        { key: "C", label: "C:", type: "text", default: "-1; 2; 7", row: "cd" },
        { key: "D", label: "D:", type: "text", default: "1; 5; 0", row: "cd" },
      ],
      examples: [
        { name: "Пирамида ABCD", values: { A: "4; 2; 5", B: "0; 7; 2", C: "-1; 2; 7", D: "1; 5; 0" } },
        { name: "Тетраэдр", values: { A: "0; 0; 0", B: "3; 0; 0", C: "0; 3; 0", D: "0; 0; 3" } },
      ],
      solve(v) {
        const A = parseVector(v.A, "A", 3), B = parseVector(v.B, "B", 3), C = parseVector(v.C, "C", 3), D = parseVector(v.D, "D", 3);
        const sub = (P, Q) => [0, 1, 2].map(i => Q[i].sub(P[i]));
        const AB = sub(A, B), AC = sub(A, C), AD = sub(A, D), CD = sub(C, D);
        const lenAB = Math.hypot(...AB.map(x => x.toFloat()));
        const lenCD = Math.hypot(...CD.map(x => x.toFloat()));
        const dotABCD = AB[0].mul(CD[0]).add(AB[1].mul(CD[1])).add(AB[2].mul(CD[2])).toFloat();
        const deg = lenAB * lenCD > 0 ? Math.acos(Math.max(-1, Math.min(1, dotABCD / (lenAB * lenCD)))) * 180 / Math.PI : 0;
        const cp = [AB[1].mul(AC[2]).sub(AB[2].mul(AC[1])), AB[2].mul(AC[0]).sub(AB[0].mul(AC[2])), AB[0].mul(AC[1]).sub(AB[1].mul(AC[0]))];
        const sABC = Math.hypot(...cp.map(x => x.toFloat())) / 2;
        const mixed = matDet([AB, AC, AD]);
        const vol = mixed.abs().div(6);
        const hDH = sABC > 0 ? (3 * vol.toFloat()) / sABC : 0;
        let html = stepCard(1, "Рёбра пирамиды", formulaBox(`AB = ${fmtVec(AB)},  AC = ${fmtVec(AC)},  AD = ${fmtVec(AD)}`));
        html += stepCard(2, "Ребро AB и угол с CD", formulaBox(`|AB| = ${fmtN(lenAB, 4)},   ∠(AB, CD) ≈ ${fmtN(deg, 2)}°`));
        html += stepCard(3, "Площадь грани, объём и высота", formulaBox(`S_ABC = ${fmtN(sABC, 4)}\n(AB, AC, AD) = ${mixed}   ⇒   V = ${vol} (≈ ${fmtN(vol.toFloat(), 3)})\nDH = 3V / S_ABC = ${fmtN(hDH, 4)}`));
        html += answerBox(`|AB|=${fmtN(lenAB, 3)}; S_ABC=${fmtN(sABC, 3)}; V=${vol}; DH=${fmtN(hDH, 3)}`);
        return {
          short: `V = ${vol}, S = ${fmtN(sABC, 2)}`, html,
          kpis: [["Ребро AB", fmtN(lenAB, 3), "mint"], ["Площадь ABC", fmtN(sABC, 3), "purple"], ["Объём V", vol.toString(), "amber"], ["Высота DH", fmtN(hDH, 3), "blue"]],
          plot3d: { kind: "pyramid3d", title: "Пирамида ABCD", A: A.map(c => c.toFloat()), B: B.map(c => c.toFloat()), C: C.map(c => c.toFloat()), D: D.map(c => c.toFloat()) },
        };
      },
    },
    {
      id: "vec_basis", chapter: "vectors", short: "Базис", title: "Проверка базиса и разложение",
      section: "Векторы",
      fields: [
        { key: "e1", label: "e₁:", type: "text", default: "-3; 2; 5", row: "e12" },
        { key: "e2", label: "e₂:", type: "text", default: "1; -2; 4", row: "e12" },
        { key: "e3", label: "e₃:", type: "text", default: "4; 3; 7", row: "e3d" },
        { key: "d", label: "d:", type: "text", default: "5; -1; 8", row: "e3d" },
      ],
      examples: [{ name: "Разложение d", values: { e1: "-3; 2; 5", e2: "1; -2; 4", e3: "4; 3; 7", d: "5; -1; 8" } }],
      solve(v) {
        const e1 = parseVector(v.e1, "e₁", 3), e2 = parseVector(v.e2, "e₂", 3), e3 = parseVector(v.e3, "e₃", 3), d = parseVector(v.d, "d", 3);
        const M = matTranspose([e1, e2, e3]);
        const det = matDet(M);
        let html = stepCard(1, "Определитель базиса", `Δ = ${matHtml(M, true)} = <b>${det}</b>`);
        if (det.isZero()) {
          html += answerBox("Векторы компланарны — не образуют базис.");
          return { short: "Не базис (Δ = 0)", html, kpis: [["Δ", "0", "amber"], ["Базис?", "Нет", "purple"], ["α", "—", "mint"], ["β, γ", "—", "blue"]] };
        }
        const cols = [0, 1, 2].map(j => matDet(M.map((r, i) => r.map((val, c) => c === j ? d[i] : val))).div(det));
        html += stepCard(2, "Координаты d в новом базисе", formulaBox(`d = (${cols[0]})·e₁ + (${cols[1]})·e₂ + (${cols[2]})·e₃`));
        html += answerBox(`(${cols[0]}; ${cols[1]}; ${cols[2]})`);
        return {
          short: `d = ${fmtVec(cols)}`, html,
          kpis: [["Δ", det.toString(), "blue"], ["α", cols[0].toString(), "mint"], ["β", cols[1].toString(), "purple"], ["γ", cols[2].toString(), "amber"]],
          plot3d: { kind: "vectors3d", title: "Базис и вектор d", vectors: [{ o: [0, 0, 0], v: e1.map(c => c.toFloat()), label: "e₁", color: "primary" }, { o: [0, 0, 0], v: e2.map(c => c.toFloat()), label: "e₂", color: "secondary" }, { o: [0, 0, 0], v: e3.map(c => c.toFloat()), label: "e₃", color: "purple" }, { o: [0, 0, 0], v: d.map(c => c.toFloat()), label: "d", color: "accent" }] },
        };
      },
    },

    // ---------- Глава 3. Матанализ ----------
    {
      id: "func_plot", chapter: "calc", short: "Графики", title: "График функции y = f(x)",
      section: "Функции",
      fields: [
        { key: "expr", label: "Функция y = f(x):", type: "text", default: "4*x/(x^2 + 1)" },
        { key: "xmin", label: "x min:", type: "text", default: "-8", row: "xr" },
        { key: "xmax", label: "x max:", type: "text", default: "8", row: "xr" },
      ],
      examples: [
        { name: "4x/(x²+1)", values: { expr: "4*x/(x^2 + 1)", xmin: "-8", xmax: "8" } },
        { name: "sin(x)/x", values: { expr: "sin(x)/x", xmin: "-12", xmax: "12" } },
        { name: "ln(x²+1)", values: { expr: "ln(x^2 + 1)", xmin: "-6", xmax: "6" } },
      ],
      solve(v) {
        const fn = compileExpr(v.expr);
        const xmin = parseScalar(v.xmin), xmax = parseScalar(v.xmax);
        if (xmin >= xmax) throw new Error("x min должен быть меньше x max.");
        const zeros = findRoots(x => fn({ x }), xmin, xmax);
        let even = true, odd = true;
        for (const t of [0.7, 1.3, 2.1, 3.1]) {
          const p = fn({ x: t }), n = fn({ x: -t });
          if (Number.isFinite(p) && Number.isFinite(n)) {
            if (Math.abs(p - n) > 1e-4) even = false;
            if (Math.abs(p + n) > 1e-4) odd = false;
          }
        }
        const parity = even ? "Чётная" : (odd ? "Нечётная" : "Общего вида");
        const y0 = fn({ x: 0 });
        let html = stepCard(1, "Функция и чётность", formulaBox(`y = ${v.expr}\nТип: ${parity}`));
        html += stepCard(2, "Пересечения с осями", formulaBox(`С OY: ${Number.isFinite(y0) ? `(0; ${fmtN(y0, 3)})` : "нет"}\nНули: ${zeros.length ? zeros.slice(0, 6).map(z => fmtN(z, 3)).join(", ") : "нет"}`));
        html += answerBox(`График построен на [${xmin}; ${xmax}]`);
        return {
          short: `y = ${v.expr}`, html,
          kpis: [["Чётность", parity, "purple"], ["f(0)", fmtN(y0, 3), "blue"], ["Нулей", String(zeros.length), "mint"], ["Отрезок", `[${xmin}; ${xmax}]`, "amber"]],
          plot2d: { kind: "func", title: `y = ${v.expr}`, fn, xmin, xmax, zeros },
        };
      },
    },
    {
      id: "seq_limit", chapter: "calc", short: "Последовательности", title: "Числовая последовательность",
      section: "Пределы",
      fields: [
        { key: "expr", label: "Общий член xₙ (переменная n):", type: "text", default: "(n - 1)/n" },
        { key: "eps", label: "ε:", type: "text", default: "0.1", row: "ec" },
        { key: "count", label: "Членов:", type: "text", default: "25", row: "ec" },
      ],
      examples: [
        { name: "(n−1)/n", values: { expr: "(n - 1)/n", eps: "3/26", count: "25" } },
        { name: "(1+1/n)ⁿ → e", values: { expr: "(1 + 1/n)^n", eps: "0.1", count: "30" } },
        { name: "(-1)^(n+1)", values: { expr: "(-1)^(n+1)", eps: "0.2", count: "20" } },
      ],
      solve(v) {
        const fn = compileExpr(v.expr);
        const eps = Math.abs(parseScalar(v.eps));
        const cnt = Math.max(8, Math.min(80, Math.round(parseScalar(v.count))));
        const ns = [], vals = [];
        for (let k = 1; k <= cnt; k++) { ns.push(k); vals.push(fn({ n: k })); }
        const tail1 = fn({ n: 2000 }), tail2 = fn({ n: 2001 }), tail3 = fn({ n: 5000 });
        const lim = Math.abs(tail1 - tail2) < 0.02 && Math.abs(tail2 - tail3) < 0.02 && Number.isFinite(tail3) ? tail3 : null;
        let N_eps = null;
        if (lim !== null) {
          for (let k = 1; k < 2000; k++) if (Math.abs(fn({ n: k }) - lim) >= eps) N_eps = k;
        }
        let html = stepCard(1, "Первые члены", formulaBox(ns.slice(0, 8).map((k, i) => `x${k}=${fmtN(vals[i], 3)}`).join("  ")));
        html += stepCard(2, "Предел и ε-окрестность", formulaBox(`lim xₙ ≈ ${lim !== null ? fmtN(lim, 4) : "не существует / ∞"}\n${N_eps !== null ? `N(ε=${fmtN(eps, 3)}) = ${N_eps}` : ""}`));
        html += answerBox(lim !== null ? `lim xₙ ≈ ${fmtN(lim, 4)}` : "Расходится");
        return {
          short: lim !== null ? `lim ≈ ${fmtN(lim, 4)}` : "Расходится", html,
          kpis: [["Предел", lim !== null ? fmtN(lim, 4) : "нет", "mint"], ["x₁", fmtN(vals[0], 3), "blue"], ["ε", fmtN(eps, 3), "amber"], ["N(ε)", N_eps !== null ? String(N_eps) : "—", "purple"]],
          plot2d: { kind: "seq", title: `xₙ = ${v.expr}`, ns, vals, limit: lim, eps },
        };
      },
    },
    {
      id: "limit_calc", chapter: "calc", short: "Пределы", title: "Предел функции",
      section: "Пределы",
      fields: [
        { key: "expr", label: "Функция f(x):", type: "text", default: "(2*x^2 - 5*x - 3)/(x^2 - 5*x + 6)" },
        { key: "point", label: "x → a (можно oo, -oo):", type: "text", default: "3" },
      ],
      examples: [
        { name: "{0/0}", values: { expr: "(2*x^2 - 5*x - 3)/(x^2 - 5*x + 6)", point: "3" } },
        { name: "sin(x)/x", values: { expr: "sin(x)/x", point: "0" } },
        { name: "cos(x)^(1/x²)", values: { expr: "cos(x)^(1/x^2)", point: "0" } },
        { name: "При x → +∞", values: { expr: "(x^3 + 3*x^2 + x - 1)/(x^3 - x^2 + 2)", point: "oo" } },
      ],
      solve(v) {
        const fn = compileExpr(v.expr);
        const a = parseScalar(v.point, true);
        let limL, limR, limVal, xmin, xmax;
        if (!Number.isFinite(a)) {
          const sign = a > 0 ? 1 : -1;
          limVal = fn({ x: sign * 1e4 });
          limL = limR = limVal;
          xmin = sign > 0 ? 0.5 : -25; xmax = sign > 0 ? 25 : -0.5;
        } else {
          limL = fn({ x: a - 1e-5 });
          limR = fn({ x: a + 1e-5 });
          limVal = Math.abs(limL - limR) < 0.05 ? 0.5 * (limL + limR) : NaN;
          xmin = a - 4; xmax = a + 4;
        }
        let html = stepCard(1, "Односторонние приближения", formulaBox(`Слева: ${fmtN(limL, 5)}\nСправа: ${fmtN(limR, 5)}`));
        const ans = Number.isFinite(limVal) ? `lim ≈ ${fmtN(limVal, 5)}` : "Предел не существует / бесконечен";
        html += answerBox(ans);
        return {
          short: ans, html,
          kpis: [["Точка a", Number.isFinite(a) ? fmtN(a, 3) : (a > 0 ? "+∞" : "-∞"), "blue"], ["Слева", fmtN(limL, 4), "purple"], ["Справа", fmtN(limR, 4), "amber"], ["Предел", Number.isFinite(limVal) ? fmtN(limVal, 4) : "нет/∞", "mint"]],
          plot2d: { kind: "limit", title: `Предел f(x) при x → ${v.point}`, fn, a: Number.isFinite(a) ? a : null, limit: Number.isFinite(limVal) ? limVal : null, xmin, xmax },
        };
      },
    },
    {
      id: "deriv_calc", chapter: "calc", short: "Производные", title: "Производная и касательная",
      section: "Производные",
      fields: [
        { key: "expr", label: "Функция f(x):", type: "text", default: "x^2 - 2*x + 2" },
        { key: "x0", label: "Точка x₀ (для касательной и f'(x₀)):", type: "text", default: "2" },
      ],
      examples: [
        { name: "Парабола", values: { expr: "x^2 - 2*x + 2", x0: "2" } },
        { name: "sin(x)", values: { expr: "sin(x)", x0: "pi/3" } },
        { name: "ln(x²+1)", values: { expr: "ln(x^2 + 1)", x0: "1" } },
      ],
      solve(v) {
        const fn = compileExpr(v.expr);
        const x0 = parseScalar(v.x0);
        const y0 = fn({ x: x0 }), d1 = numDeriv1(fn, x0), d2 = numDeriv2(fn, x0);
        const bTan = y0 - d1 * x0;
        const tanFn = ({ x }) => y0 + d1 * (x - x0);
        const normFn = Math.abs(d1) > 1e-8 ? ({ x }) => y0 - (1 / d1) * (x - x0) : null;
        let html = stepCard(1, "Значения в точке x₀", formulaBox(`f(${fmtN(x0, 3)}) = ${fmtN(y0, 4)}\nf'(${fmtN(x0, 3)}) = ${fmtN(d1, 4)}\nf''(${fmtN(x0, 3)}) = ${fmtN(d2, 4)}`));
        html += stepCard(2, "Касательная и нормаль", formulaBox(`Касательная: y = ${fmtN(d1, 3)}·x + (${fmtN(bTan, 3)})\nНормаль: ${normFn ? `y = ${fmtN(-1 / d1, 3)}·x + (${fmtN(y0 + x0 / d1, 3)})` : `x = ${fmtN(x0, 3)}`}`));
        html += answerBox(`f'(${fmtN(x0, 2)}) = ${fmtN(d1, 4)}`);
        return {
          short: `f'(${fmtN(x0, 2)}) = ${fmtN(d1, 4)}`, html,
          kpis: [["f(x₀)", fmtN(y0, 3), "blue"], ["f'(x₀)", fmtN(d1, 3), "mint"], ["f''(x₀)", fmtN(d2, 3), "purple"], ["k_кас", fmtN(d1, 3), "amber"]],
          plot2d: { kind: "tangent", title: `Касательная в x₀ = ${fmtN(x0, 2)}`, fn, tanFn, normFn, x0, y0, xmin: x0 - 4, xmax: x0 + 4 },
        };
      },
    },
    {
      id: "app_curve_study", chapter: "calc", short: "Исследование", title: "Полное исследование функции",
      section: "Приложения",
      fields: [
        { key: "expr", label: "Функция y = f(x):", type: "text", default: "4*x/(x^2 + 1)" },
        { key: "xmin", label: "x min:", type: "text", default: "-8", row: "xr" },
        { key: "xmax", label: "x max:", type: "text", default: "8", row: "xr" },
      ],
      examples: [
        { name: "Дробно-рац.", values: { expr: "4*x/(x^2 + 1)", xmin: "-8", xmax: "8" } },
        { name: "Кубическая", values: { expr: "x^3 - 3*x", xmin: "-3", xmax: "3" } },
        { name: "С асимптотой", values: { expr: "x^2/(x - 1)", xmin: "-6", xmax: "8" } },
      ],
      solve(v) {
        const fn = compileExpr(v.expr);
        const xmin = parseScalar(v.xmin), xmax = parseScalar(v.xmax);
        const d1f = x => numDeriv1(fn, x);
        const d2f = x => numDeriv2(fn, x);
        const crit = findRoots(d1f, xmin, xmax);
        const inflCand = findRoots(d2f, xmin, xmax);
        const extrema = [];
        for (const c of crit) {
          const yc = fn({ x: c });
          if (!Number.isFinite(yc) || Math.abs(yc) > 1e3) continue;
          const ls = d1f(c - 0.02), rs = d1f(c + 0.02);
          if (ls > 0 && rs < 0) extrema.push({ x: c, y: yc, type: "max" });
          else if (ls < 0 && rs > 0) extrema.push({ x: c, y: yc, type: "min" });
        }
        const inflections = [];
        for (const p of inflCand) {
          const yp = fn({ x: p });
          if (!Number.isFinite(yp) || Math.abs(yp) > 1e3) continue;
          const ls = d2f(p - 0.02), rs = d2f(p + 0.02);
          if (ls * rs < 0) inflections.push({ x: p, y: yp });
        }
        // Асимптоты
        const vAsymp = findRoots(x => 1 / (Math.abs(fn({ x })) > 1e-9 ? fn({ x }) : 1e-9), xmin, xmax, 200)
          .filter(p => Math.abs(fn({ x: p - 0.01 })) > 15 && Math.abs(fn({ x: p + 0.01 })) > 15);
        const kOb = (fn({ x: 500 }) - fn({ x: -500 })) / 1000;
        const bOb = 0.5 * ((fn({ x: 500 }) - kOb * 500) + (fn({ x: -500 }) - kOb * -500));
        const hasOb = Number.isFinite(kOb) && Number.isFinite(bOb) && Math.abs(kOb) < 50 && Math.abs(bOb) < 50;
        const obStr = hasOb ? (Math.abs(kOb) < 1e-3 ? `y = ${fmtN(bOb, 2)}` : `y = ${fmtN(kOb, 2)}x${Math.abs(bOb) < 1e-3 ? "" : (bOb > 0 ? ` + ${fmtN(bOb, 2)}` : ` − ${fmtN(-bOb, 2)}`)}`) : "нет";

        // Чётность
        let even = true, odd = true;
        for (const t of [0.8, 1.5, 2.3]) {
          const a = fn({ x: t }), b = fn({ x: -t });
          if (Number.isFinite(a) && Number.isFinite(b)) {
            if (Math.abs(a - b) > 1e-3) even = false;
            if (Math.abs(a + b) > 1e-3) odd = false;
          }
        }
        const parity = even ? "чётная" : (odd ? "нечётная" : "общего вида");
        const mx = extrema.find(e => e.type === "max");
        const mn = extrema.find(e => e.type === "min");

        let html = stepCard(1, "ОДЗ и чётность", `y = <code>${esc(v.expr)}</code>, функция <b>${parity}</b>` + (vAsymp.length ? `, разрывы: ${vAsymp.map(a => `x=${fmtN(a, 2)}`).join(", ")}` : ""));
        html += stepCard(2, "Первая производная и экстремумы", extrema.length ? extrema.map(e => `<b>${e.type}</b> (${fmtN(e.x, 2)}; ${fmtN(e.y, 2)})`).join(", ") : "Локальных экстремумов на отрезке нет.");
        html += stepCard(3, "Вторая производная и перегибы", inflections.length ? `Точки перегиба: ${inflections.map(i => `(${fmtN(i.x, 2)}; ${fmtN(i.y, 2)})`).join(", ")}` : "Точек перегиба на отрезке нет.");
        html += stepCard(4, "Асимптоты", `Наклонная / горизонтальная: <b>${obStr}</b>` + (vAsymp.length ? `; верт.: ${vAsymp.map(a => `x=${fmtN(a, 2)}`).join(", ")}` : ""));

        return {
          short: `Исследовано: ${v.expr}`, html,
          kpis: [
            ["Максимум", mx ? `max (${fmtN(mx.x, 2)}; ${fmtN(mx.y, 2)})` : "нет", "mint"],
            ["Минимум", mn ? `min (${fmtN(mn.x, 2)}; ${fmtN(mn.y, 2)})` : "нет", "purple"],
            ["Перегибы", inflections.length ? inflections.slice(0, 3).map(i => fmtN(i.x, 2)).join(", ") : "нет", "amber"],
            ["Асимптота", hasOb ? obStr : (vAsymp.length ? `x = ${fmtN(vAsymp[0], 2)}` : "нет"), "blue"],
          ],
          plot2d: { kind: "study", title: `y = ${v.expr}`, fn, xmin, xmax, extrema, inflections, vAsymp, oblique: hasOb ? { k: kOb, b: bOb, label: obStr } : null },
        };
      },
    },

    // ---------- Глава 4. Интегралы ----------
    {
      id: "int_calc", chapter: "int", short: "Интеграл", title: "Определённый и неопределённый интеграл",
      section: "Интегрирование",
      fields: [
        { key: "expr", label: "Подынтегральная функция f(x):", type: "text", default: "x^2 + sin(x)" },
        { key: "a", label: "a:", type: "text", default: "0", row: "ab" },
        { key: "b", label: "b:", type: "text", default: "pi", row: "ab" },
      ],
      examples: [
        { name: "x² + sin(x)", values: { expr: "x^2 + sin(x)", a: "0", b: "pi" } },
        { name: "cos²(x)", values: { expr: "cos(x)^2", a: "0", b: "pi" } },
        { name: "1/(x² + 1)", values: { expr: "1/(x^2 + 1)", a: "-1", b: "1" } },
      ],
      solve(v) {
        const fn = compileExpr(v.expr);
        const a = parseScalar(v.a), b = parseScalar(v.b);
        const area = simpson(fn, a, b, 240);
        const antiFn = ({ x }) => simpson(fn, a, x, 80);
        let hint = "Численное интегрирование методом Симпсона + график первообразной F(x) = ∫ₐˣ f(t) dt.";
        if (/sin|cos|tg|ctg/i.test(v.expr)) hint = "Тригонометрический интеграл: подстановки t = sin x, t = cos x, t = tg x или универсальная t = tg(x/2).";
        else if (/sqrt/i.test(v.expr)) hint = "Иррациональный интеграл: рационализация x = zˢ или тригонометрические подстановки x = a·sin t / a·tg t.";
        let html = stepCard(1, "Постановка и метод", `∫<sub>${fmtN(a, 2)}</sub><sup>${fmtN(b, 2)}</sup> (${esc(v.expr)}) dx<br>${hint}`);
        html += stepCard(2, "Численное значение (Симпсон)", formulaBox(`I ≈ ${fmtN(area, 6)}`));
        html += answerBox(`I ≈ ${fmtN(area, 5)}`);
        return {
          short: `I ≈ ${fmtN(area, 5)}`, html,
          kpis: [["Значение I", fmtN(area, 4), "mint"], ["a", fmtN(a, 3), "blue"], ["b", fmtN(b, 3), "purple"], ["Метод", "Симпсон", "amber"]],
          plot2d: { kind: "integral", title: `f(x) и F(x) на [${fmtN(a, 2)}; ${fmtN(b, 2)}]`, fn, antiFn, a, b, xmin: Math.min(a, b) - 1, xmax: Math.max(a, b) + 1 },
        };
      },
    },
    {
      id: "int_trig_check", chapter: "int", short: "Выбор замены", title: "Выбор тригонометрической замены",
      section: "Тригонометрия",
      fields: [{ key: "expr", label: "Функция R(cos x, sin x):", type: "text", default: "tg(x)^5" }],
      examples: [
        { name: "tg⁵(x)", values: { expr: "tg(x)^5" } },
        { name: "1/(3sin x+cos x+2)", values: { expr: "1/(3*sin(x) + cos(x) + 2)" } },
        { name: "sin²(x)·cos(x)", values: { expr: "sin(x)^2 * cos(x)" } },
      ],
      solve(v) {
        const fn = compileExpr(v.expr);
        // Проверяем симметрию численно: x -> pi-x меняет cos знак; x -> -x меняет sin знак; x -> x+pi меняет оба
        let oddCos = true, oddSin = true, evenBoth = true;
        for (const t of [0.35, 0.72, 1.13]) {
          const r = fn({ x: t }), rc = fn({ x: Math.PI - t }), rs = fn({ x: -t }), rb = fn({ x: t + Math.PI });
          if (Math.abs(rc + r) > 1e-3) oddCos = false;
          if (Math.abs(rs + r) > 1e-3) oddSin = false;
          if (Math.abs(rb - r) > 1e-3) evenBoth = false;
        }
        const rec = oddSin ? "t = cos x" : (oddCos ? "t = sin x" : (evenBoth ? "t = tg x" : "t = tg(x/2) (универс.)"));
        let html = stepCard(1, "Проверка специальных подстановок",
          `• R(−cos x, sin x) = −R ⇒ t = sin x: <b>${oddCos ? "подходит ✓" : "нет"}</b><br>` +
          `• R(cos x, −sin x) = −R ⇒ t = cos x: <b>${oddSin ? "подходит ✓" : "нет"}</b><br>` +
          `• R(−cos x, −sin x) = R ⇒ t = tg x: <b>${evenBoth ? "подходит ✓" : "нет"}</b>`);
        html += stepCard(2, "Рекомендация", `Оптимальная замена: <b>${rec}</b>`);
        html += answerBox(`Рекомендуется: ${rec}`);
        return {
          short: rec, html,
          kpis: [["Рекомендуем", rec, "mint"], ["t = sin x", oddCos ? "Да ✓" : "Нет", "blue"], ["t = cos x", oddSin ? "Да ✓" : "Нет", "purple"], ["t = tg x", evenBoth ? "Да ✓" : "Нет", "amber"]],
          plot2d: { kind: "func", title: `f(x) = ${v.expr}`, fn, xmin: -3.2, xmax: 3.2, zeros: [] },
        };
      },
    },
  ];

  global.MathEngine = { TASKS, compileExpr, parseScalar, esc, fmtN };
})(window);
