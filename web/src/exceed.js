// 기준을 벗어난 날을 시간축 하나에 모읍니다. 위: 예측 상한을 넘은 날 (점 높이 = 상한의 몇 배).
// 아래 두 줄: 경보 구간(수준 변화가 경보선 밖)과 사건 달력. 색은 style.css의 .chart 규칙에 둡니다.
import { monthTicks, niceTicks } from "./chart.js";

const NS = "http://www.w3.org/2000/svg";
const PAD = { top: 26, right: 12, left: 44 };
const PLOT = 116; // 점 영역 높이
const LANE = 14; // 경보·사건 줄 높이
const TICK_GAP = 56;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const node = (tag, attrs = {}, text) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
};

/**
 * @typedef {object} Item 가리키면 읽어 줄 것 하나
 * @property {string} date 누르면 매일 점검에서 보여 줄 날짜
 * @property {string} label 읽어 주는 글
 */

/**
 * svg 안을 지우고 새로 그립니다. 폭이 바뀌면 다시 부릅니다.
 * @param {SVGSVGElement} svg
 * @param {object} o
 * @param {string[]} o.dates ISO 날짜, 오름차순 (x축은 거래일 순번)
 * @param {{i: number, ratio: number, item: Item}[]} o.outs 상한을 넘은 날. ratio = 하루 변동 ÷ 상한
 * @param {{from: number, to: number, up: boolean, item: Item}[]} o.spans 경보 구간
 * @param {{i: number, item: Item}[]} o.marks 사건
 * @param {{i: number, label: string}} [o.vline]
 * @param {(item: Item | null) => void} o.onHover null이면 기본 글로 돌아감
 * @param {(date: string) => void} o.onPick
 */
export function exceedChart(svg, { dates, outs, spans, marks, vline, onHover, onPick }) {
  const width = svg.getBoundingClientRect().width;
  const pw = width - PAD.left - PAD.right;
  svg.replaceChildren();
  if (dates.length < 2 || pw < 80) return;

  const x = (i) => PAD.left + (i / (dates.length - 1)) * pw;
  const ticks = niceTicks(1, Math.max(1.2, ...outs.map((o) => o.ratio)), 3).filter((t) => t >= 1);
  const [y0, y1] = [1, ticks.at(-1)];
  const base = PAD.top + PLOT;
  const y = (v) => base - ((v - y0) / (y1 - y0)) * PLOT;
  const laneB = base + 10; // 경보 줄 위끝
  const laneC = laneB + LANE + 6; // 사건 줄 위끝
  const axis = laneC + LANE + 16;

  const out = [];
  for (const t of ticks) {
    out.push(node("line", { class: t === 1 ? "axis" : "grid", x1: PAD.left, x2: PAD.left + pw, y1: y(t), y2: y(t) }));
    out.push(node("text", { x: PAD.left - 6, y: y(t) + 4, "text-anchor": "end" }, t === 1 ? "상한" : `×${t}`));
  }
  out.push(node("text", { x: PAD.left - 6, y: laneB + LANE - 3, "text-anchor": "end" }, "경보"));
  out.push(node("text", { x: PAD.left - 6, y: laneC + LANE - 3, "text-anchor": "end" }, "사건"));
  for (const t of monthTicks(dates, Math.floor(pw / TICK_GAP))) {
    out.push(node("text", { x: x(t.i), y: axis, "text-anchor": "middle" }, MONTHS[t.month - 1]));
    if (t.month === 1) out.push(node("text", { x: x(t.i), y: axis + 14, "text-anchor": "middle" }, t.year));
  }
  if (vline && vline.i >= 0) {
    out.push(node("line", { class: "vline", x1: x(vline.i), x2: x(vline.i), y1: PAD.top - 6, y2: laneC + LANE }));
    out.push(node("text", { x: x(vline.i) + 4, y: PAD.top - 10 }, vline.label));
  }

  // 그림 위에 투명한 큰 표적을 얹어, 작은 점도 쉽게 가리키고 누르게 합니다. 키보드로도 갑니다.
  const target = (shape, attrs, item) => {
    const hit = node(shape, { ...attrs, class: "hit-item", tabindex: 0, role: "button", "aria-label": item.label });
    const enter = () => onHover(item);
    hit.addEventListener("pointerenter", enter);
    hit.addEventListener("focus", enter);
    hit.addEventListener("pointerleave", () => onHover(null));
    hit.addEventListener("blur", () => onHover(null));
    hit.addEventListener("click", () => onPick(item.date));
    hit.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onPick(item.date); } });
    return hit;
  };
  const hits = [];
  for (const s of spans) {
    const [x0, x1] = [x(s.from), Math.max(x(s.to), x(s.from) + 3)];
    out.push(node("rect", { class: `span ${s.up ? "up" : "down"}`, x: x0, y: laneB, width: x1 - x0, height: LANE, rx: 2 }));
    hits.push(target("rect", { x: x0 - 4, y: laneB - 3, width: x1 - x0 + 8, height: LANE + 6 }, s.item));
  }
  for (const m of marks) {
    out.push(node("rect", { class: "mark", x: x(m.i) - 1.5, y: laneC + 2, width: 3, height: LANE - 4 }));
    hits.push(target("rect", { x: x(m.i) - 5, y: laneC - 2, width: 10, height: LANE + 4 }, m.item));
  }
  for (const o of outs) {
    out.push(node("line", { class: "stem", x1: x(o.i), x2: x(o.i), y1: base, y2: y(o.ratio) }));
    out.push(node("circle", { class: "dot", cx: x(o.i), cy: y(o.ratio), r: 4.5 }));
    hits.push(target("circle", { cx: x(o.i), cy: y(o.ratio), r: 11 }, o.item));
  }
  // 가장 높은 점 하나만 날짜를 붙입니다 (나머지는 가리키면 읽어 줌)
  const top = outs.reduce((a, b) => (b.ratio > (a?.ratio ?? 0) ? b : a), null);
  if (top) {
    const right = x(top.i) > PAD.left + pw * 0.85;
    out.push(node("text", { x: x(top.i) + (right ? -8 : 8), y: y(top.ratio) + 4, "text-anchor": right ? "end" : "start" },
      dates[top.i].slice(2)));
  }
  svg.append(...out, ...hits);
}
