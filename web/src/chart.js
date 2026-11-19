// SVG 선 차트. 화면 폭을 재서 실제 픽셀 크기로 그립니다 (휴대폰에서도 글자 크기가 줄지 않음).
// 여기서는 모양만 정하고, 색과 굵기는 style.css의 .chart 규칙에 둡니다.
const NS = "http://www.w3.org/2000/svg";
const PAD = { top: 20, right: 12, bottom: 38, left: 36 };
const TICK_GAP = 56; // x축 눈금 사이 최소 간격(px)
const CHAR = 7; // 글자 하나의 어림 폭(px). 구역 이름이 들어갈 자리가 되는지 잴 때 씀
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const r1 = (v) => Math.round(v * 10) / 10;

/**
 * 선의 d 속성. ys가 null인 곳에서 선을 끊습니다.
 * @param {number[]} xs
 * @param {(number | null)[]} ys
 * @returns {string}
 */
export function pathD(xs, ys) {
  return ys.map((y, i) => (y == null ? "" : `${ys[i - 1] == null ? "M" : "L"}${r1(xs[i])},${r1(y)}`)).join("");
}

/**
 * 띠(lo~hi)의 d 속성. 둘 다 값이 있는 구간마다 닫힌 도형 하나.
 * @param {number[]} xs
 * @param {(number | null)[]} lo
 * @param {(number | null)[]} hi
 * @returns {string}
 */
export function bandD(xs, lo, hi) {
  const ok = (i) => lo[i] != null && hi[i] != null;
  const point = (ys) => (i) => `${r1(xs[i])},${r1(ys[i])}`;
  let d = "";
  for (let i = 0; i < xs.length; i++) {
    if (!ok(i)) continue;
    let end = i;
    while (ok(end + 1)) end++;
    const run = Array.from({ length: end - i + 1 }, (_, k) => i + k);
    d += `M${[...run.map(point(hi)), ...run.toReversed().map(point(lo))].join("L")}Z`;
    i = end;
  }
  return d;
}

/**
 * min~max를 덮는 눈금. 간격은 1·2·5 × 10^k 중에서 고릅니다.
 * @param {number} min
 * @param {number} max
 * @param {number} [count] 눈금 칸 수의 어림
 * @returns {number[]}
 */
export function niceTicks(min, max, count = 4) {
  const span = max > min ? max - min : 1;
  const pow = 10 ** Math.floor(Math.log10(span / count));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= span / count);
  const first = Math.floor(min / step);
  const last = Math.ceil((min + span) / step);
  return Array.from({ length: last - first + 1 }, (_, k) => Number(((first + k) * step).toFixed(10)));
}

/**
 * 달이 바뀌는 자리의 눈금. max개를 넘으면 2·3·6·12달 간격으로 줄입니다.
 * @param {string[]} dates ISO 날짜, 오름차순
 * @param {number} max
 * @returns {{i: number, year: string, month: number}[]}
 */
export function monthTicks(dates, max) {
  const starts = dates.flatMap((d, i) =>
    i > 0 && d.slice(0, 7) !== dates[i - 1].slice(0, 7) ? [{ i, year: d.slice(0, 4), month: Number(d.slice(5, 7)) }] : []);
  const every = (k) => starts.filter((s) => (s.month - 1) % k === 0);
  return every([1, 2, 3, 6].find((k) => every(k).length <= max) ?? 12);
}

/**
 * @typedef {object} ChartOpts
 * @property {string[]} dates ISO 날짜, 오름차순
 * @property {(number | null)[]} ys 선 하나
 * @property {{lo: (number | null)[], hi: (number | null)[]}} [band]
 * @property {number[]} [dots] 선 위에 점을 찍을 자리
 * @property {number[]} [marks] x축 아래에 표시할 자리
 * @property {{from: number, to: number, kind: string, label?: string}[]} [zones] 세로 구역
 * @property {{i: number, label: string}} [vline]
 * @property {number[]} [hlines]
 * @property {(date: string) => void} [onPick] 포인터가 가리킨 날짜를 받음
 */

/** 눈금과 좌표 함수. 그릴 자리가 없으면 null. */
function layout(width, height, { dates, ys, band, hlines = [] }) {
  const n = dates.length;
  const pw = width - PAD.left - PAD.right;
  const ph = height - PAD.top - PAD.bottom;
  if (n === 0 || pw < 40 || ph < 40) return null;
  const values = [...ys, ...(band ? [...band.lo, ...band.hi] : []), ...hlines].filter((v) => v != null);
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const [y0, y1] = [ticks[0], ticks.at(-1)];
  return {
    n, pw, ticks,
    left: PAD.left, right: PAD.left + pw, top: PAD.top, bottom: PAD.top + ph,
    x: (i) => PAD.left + (n > 1 ? (i / (n - 1)) * pw : pw / 2),
    y: (v) => PAD.top + (1 - (v - y0) / (y1 - y0)) * ph,
  };
}

const node = (tag, attrs = {}, text) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
};

function zoneNodes(g, zones) {
  return zones.flatMap((z) => {
    const [x0, x1] = [Math.max(g.left, g.x(z.from) - 1.5), Math.min(g.right, g.x(z.to) + 1.5)];
    const rect = node("rect", { class: `zone ${z.kind}`, x: x0, y: g.top, width: x1 - x0, height: g.bottom - g.top });
    const fits = z.label && z.label.length * CHAR + 8 <= x1 - x0; // 들어갈 때만 이름을 적음
    return fits ? [rect, node("text", { x: (x0 + x1) / 2, y: g.top + 16, "text-anchor": "middle" }, z.label)] : [rect];
  });
}

function axisNodes(g, dates) {
  const digits = Math.max(...g.ticks.map((t) => (String(t).split(".")[1] ?? "").length));
  const yAxis = g.ticks.flatMap((t) => [
    node("line", { class: t === 0 ? "axis" : "grid", x1: g.left, x2: g.right, y1: g.y(t), y2: g.y(t) }),
    node("text", { x: g.left - 6, y: g.y(t) + 4, "text-anchor": "end" }, t.toFixed(digits).replace("-", "−")),
  ]);
  const xAxis = monthTicks(dates, Math.floor(g.pw / TICK_GAP)).flatMap((t, k) => [
    node("text", { x: g.x(t.i), y: g.bottom + 20, "text-anchor": "middle" }, MONTHS[t.month - 1]),
    ...(k === 0 || t.month === 1 ? [node("text", { x: g.x(t.i), y: g.bottom + 34, "text-anchor": "middle" }, t.year)] : []),
  ]);
  return [...yAxis, ...xAxis];
}

function dataNodes(g, { dates, ys, band, dots = [], marks = [], vline, hlines = [] }) {
  const xs = dates.map((_, i) => g.x(i));
  const py = (vs) => vs.map((v) => (v == null ? null : g.y(v)));
  const nodes = [];
  if (band) nodes.push(node("path", { class: "band", d: bandD(xs, py(band.lo), py(band.hi)) }));
  for (const v of hlines) nodes.push(node("line", { class: "threshold", x1: g.left, x2: g.right, y1: g.y(v), y2: g.y(v) }));
  if (vline && vline.i >= 0) {
    const vx = g.x(vline.i);
    const flip = vx > g.left + g.pw * 0.7; // 오른쪽 끝에 가까우면 이름을 선 왼쪽에 둠
    nodes.push(
      node("line", { class: "vline", x1: vx, x2: vx, y1: g.top, y2: g.bottom }),
      node("text", { x: vx + (flip ? -4 : 4), y: g.top - 7, "text-anchor": flip ? "end" : "start" }, vline.label),
    );
  }
  nodes.push(node("path", { class: "line", d: pathD(xs, py(ys)) }));
  for (const i of dots) nodes.push(node("circle", { class: "dot", cx: g.x(i), cy: g.y(ys[i]), r: 4 }));
  for (const i of marks) nodes.push(node("rect", { class: "mark", x: g.x(i) - 1.5, y: g.bottom + 2, width: 3, height: 6 }));
  return nodes;
}

/**
 * svg 안을 지우고 새로 그립니다. 폭이 바뀌면 다시 부릅니다.
 * @param {SVGSVGElement} svg
 * @param {ChartOpts} opts
 * @returns {{highlight: (date: string | null) => void}}
 */
export function lineChart(svg, opts) {
  const { dates, ys, zones = [], onPick } = opts;
  const box = svg.getBoundingClientRect();
  const g = layout(box.width, box.height, opts);
  svg.replaceChildren();
  if (!g) return { highlight() {} };

  const rule = node("line", { class: "cursor", y1: g.top, y2: g.bottom });
  const knob = node("circle", { class: "knob", r: 4 });
  const cursor = node("g", { visibility: "hidden" });
  cursor.append(rule, knob);
  svg.append(...zoneNodes(g, zones), ...axisNodes(g, dates), ...dataNodes(g, opts), cursor);

  if (onPick) {
    const hit = node("rect", { class: "hit", x: g.left, y: g.top, width: g.pw, height: g.bottom - g.top + PAD.bottom });
    const pick = (ev) => {
      const ratio = (ev.clientX - svg.getBoundingClientRect().left - g.left) / g.pw;
      onPick(dates[Math.max(0, Math.min(g.n - 1, Math.round(ratio * (g.n - 1))))]);
    };
    hit.addEventListener("pointermove", pick);
    hit.addEventListener("pointerdown", pick);
    svg.append(hit);
  }

  return {
    highlight(date) {
      const i = dates.indexOf(date);
      cursor.setAttribute("visibility", i < 0 ? "hidden" : "visible");
      if (i < 0) return;
      rule.setAttribute("x1", g.x(i));
      rule.setAttribute("x2", g.x(i));
      knob.setAttribute("visibility", ys[i] == null ? "hidden" : "inherit");
      if (ys[i] != null) { knob.setAttribute("cx", g.x(i)); knob.setAttribute("cy", g.y(ys[i])); }
    },
  };
}
