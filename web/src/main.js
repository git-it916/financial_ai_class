import { lineChart } from "./chart.js";
import { validate } from "./contract.js";
import { dateLink, el } from "./dom.js";
import { exceedChart } from "./exceed.js";
import { COLORS, mountRoom } from "./room.js";

const TABS = ["daily", "flagged", "talk"]; // 주소 끝의 #이름과 같음
const STALE_MS = 4 * 24 * 3600 * 1000; // 주말을 넘기고, 예약 실행이 하루 밀려도 띠가 뜨지 않는 길이
const YEAR = 250; // "최근 1년"으로 보일 거래일 수

const $ = (id) => document.getElementById(id);
const pct = (x, digits = 0) => `${(x * 100).toFixed(digits)}%`;
const signed = (x, digits) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(digits)}`;
const f2 = (x) => x.toFixed(2);

function banner(kind, text) {
  $("banners").append(el("p", { className: `banner ${kind}`, role: kind === "info" ? "status" : "alert" }, text));
}

function who(agent) {
  const node = el("span", { className: "who" }, agent.name);
  node.style.setProperty("--who", COLORS[agent.id] ?? COLORS.skeptic);
  return node;
}

function fillTable(table, head, rows, emptyText) {
  const body = rows.length ? rows : [el("tr", {}, el("td", { colSpan: head.length, className: "empty" }, emptyText))];
  table.replaceChildren(
    el("thead", {}, el("tr", {}, ...head.map((h) => el("th", { scope: "col" }, h)))),
    el("tbody", {}, ...body),
  );
}

// 결론 문장은 result.md에서 옮긴 것입니다. paper 값이 바뀌면 문장도 손으로 다시 봐야 합니다.
function renderHero({ paper }) {
  const stat = (value, qualifier, label) =>
    el("div", {}, el("dt", {}, label), el("dd", {}, value, el("small", {}, qualifier)));
  $("why").textContent = `새로 열린 02~09시는 원래 하루 변동의 ${pct(paper.gap_share)}만 나오던 조용한 시간대였습니다.`;
  $("stats").replaceChildren(
    stat(`${signed(paper.tau, 3)}%p`, `p = ${f2(paper.tau_p)}`, "시행 전후 하루 변동 차이"),
    stat(pct(paper.gap_share), `시간으로는 ${pct(paper.clock_share)}`, "02~09시가 하루 변동에서 차지하던 몫"),
  );
}

// 결론을 방보다 먼저 보여 줍니다. 재생을 끝까지 봐야 요점을 아는 구조였음.
function renderTalk({ talk, agents, events }, onDate) {
  const agentOf = Object.fromEntries(agents.map((a) => [a.id, a]));
  const eventOf = Object.fromEntries(events.map((ev) => [ev.id, ev]));
  $("summary").hidden = !talk;
  $("talk-log").hidden = !talk;
  if (!talk) {
    $("talk-note").textContent = "이 기준일엔 토의가 없습니다 (API 키 없이 돌리면 건너뜀).";
    return;
  }
  $("talk-note").textContent = `${talk.date} 기준 · 에이전트 ${agents.length}명 · 발언 ${talk.messages.length}개`;

  const overall = talk.messages.filter((m) => m.about === "overall");
  const dates = [...new Set(talk.messages.map((m) => m.date).filter(Boolean))].sort().reverse();
  const cited = [...new Set(talk.messages.flatMap((m) => m.event_ids))].map((id) => eventOf[id]);
  $("summary").replaceChildren(
    ...(overall.length ? overall.map((m) => el("p", { className: "verdict" }, m.text)) : [el("p", { className: "muted" }, "결론 발언 없음")]),
    ...(dates.length ? [el("p", { className: "muted" }, "언급한 날 ", ...dates.flatMap((day, i) => [...(i ? [", "] : []), dateLink(day, onDate)]))] : []),
    ...(cited.length ? [el("p", { className: "muted" }, `언급한 사건 ${cited.map((ev) => `${ev.date} ${ev.event}`).join(" / ")}`)] : []),
  );

  $("log").replaceChildren(...talk.messages.map((m, i) => {
    const refs = m.event_ids.map((id) => `${eventOf[id].date} ${eventOf[id].event}`).join(" / ");
    const meta = [...(m.date ? [dateLink(m.date, onDate)] : []), ...(refs ? [`${m.date ? " · " : ""}사건 달력: ${refs}`] : [])];
    const same = talk.messages[i - 1]?.speaker === m.speaker; // 이어 말하면 이름은 한 번만
    return el("li", { className: same ? "same" : "" }, who(agentOf[m.speaker]), el("span", { className: "say" }, m.text),
      ...(meta.length ? [el("span", { className: "muted" }, ...meta)] : []));
  }));
}

function renderCaptions({ series, breaks, outliers, meta }) {
  const last = series.at(-1);
  const verdict = last.hi == null
    ? "이날은 예측 범위가 없습니다."
    : last.out ? `예측 상한 ${f2(last.hi)}%를 넘었습니다.` : `예측 상한 ${f2(last.hi)}% 안쪽입니다.`;
  $("daily-lead").replaceChildren(
    `${last.date} 환율 변동률은 절댓값 기준 ${f2(last.absr)}%로, ${verdict}`,
    el("span", { className: "stamp" }, `갱신 ${meta.generated_at.slice(0, 16).replace("T", " ")}`),
  );
  $("cap-a").textContent = `예측 상한을 넘은 거래일은 24시간 거래 시행 전 ${outliers.n_pre}일 중 ${pct(outliers.share_pre, 1)}, 시행 후 ${outliers.n_post}일 중 ${pct(outliers.share_post, 1)}였습니다.`;
  const over = Math.abs(breaks.reform_tau) > breaks.threshold;
  $("cap-b").textContent = `경보선은 ±${breaks.threshold.toFixed(3)}%p로, 시행 전 거래일의 ${pct(breaks.false_alarm)}가 이 범위를 벗어나도록 정했습니다. `
    + `시행일(${meta.reform})의 추정치는 ${signed(breaks.reform_tau, 3)}%p로 ${over ? "경보선을 벗어났습니다" : "기준 범위 안에 있습니다"}. 최근 59거래일의 추정치는 후속 자료가 쌓이면 표시합니다.`;
}

function chartA(rows, { events, meta }) {
  return {
    dates: rows.map((r) => r.date),
    ys: rows.map((r) => r.absr),
    band: { lo: rows.map((r) => r.lo ?? null), hi: rows.map((r) => r.hi ?? null) },
    dots: rows.flatMap((r, i) => (r.out ? [i] : [])),
    // 사건이 쉬는 날에 있으면 바로 다음 거래일에 표시합니다
    marks: events.filter((ev) => ev.date >= rows[0].date).map((ev) => rows.findIndex((r) => r.date >= ev.date)).filter((i) => i >= 0),
    vline: { i: rows.findIndex((r) => r.date === meta.reform), label: "시행일" },
  };
}

function chartB(rows, { breaks, meta }) {
  const tau = rows.map((r) => r.tau ?? null);
  const known = tau.findLastIndex((v) => v != null);
  const flagged = breaks.spans
    .map((s) => ({ from: rows.findIndex((r) => r.date >= s.start), to: rows.findLastIndex((r) => r.date <= s.end), kind: "flag" }))
    .filter((z) => z.from >= 0 && z.to >= z.from);
  const pending = known >= 0 && known < rows.length - 1 ? [{ from: known + 1, to: rows.length - 1, kind: "pending", label: "집계 전" }] : [];
  return {
    dates: rows.map((r) => r.date),
    ys: tau,
    zones: [...flagged, ...pending],
    hlines: [breaks.threshold, -breaks.threshold],
    vline: { i: rows.findIndex((r) => r.date === meta.reform), label: "시행일" },
  };
}

function readA(row, events) {
  return [
    row.date,
    `|r| ${f2(row.absr)}%`,
    row.hi == null ? "예측 범위 없음" : row.lo > 0 ? `예측 범위 ${f2(row.lo)}~${f2(row.hi)}%` : `예측 상한 ${f2(row.hi)}%`,
    ...(row.out ? ["예측 상한 초과"] : []),
    ...events.filter((ev) => ev.date === row.date).map((ev) => ev.event),
  ].join(" · ");
}

function readB(row, threshold, lastTau) {
  if (row.tau == null) {
    const tail = lastTau && lastTau.date < row.date ? ` (마지막 추정 ${lastTau.date} ${signed(lastTau.tau, 3)}%p)` : "";
    return `${row.date} · 수준 변화 추정치 없음${tail}`;
  }
  return `${row.date} · τ ${signed(row.tau, 3)}%p${Math.abs(row.tau) > threshold ? " · 경보 구간" : ""}`;
}

function flaggedRows({ series, breaks }, onDate) {
  const pick = (date) => dateLink(date, onDate);
  const row = (from, to, ...cells) => {
    const tr = el("tr", {}, ...cells.map((c) => (c instanceof Node ? c : el("td", {}, c))));
    Object.assign(tr.dataset, { from, to });
    return tr;
  };
  const num = (text) => el("td", { className: "num" }, text);
  const bound = `±${breaks.threshold.toFixed(3)}%p`;
  return [
    ...series.filter((r) => r.out).map((r) =>
      row(r.date, r.date, el("td", {}, pick(r.date)), "일간 변동률 |r|", num(`${f2(r.absr)}%`), num(`${f2(r.hi)}%`))),
    ...breaks.spans.map((s) => {
      const end = s.start.slice(0, 4) === s.end.slice(0, 4) ? s.end.slice(5) : s.end;
      const dateCell = s.start === s.end ? el("td", {}, pick(s.start)) : el("td", {},
        s.start, el("span", { className: "range-end" }, ` ~ ${end}`),
        el("small", { className: "peak-date" }, "최대 변동일 ", pick(s.peak)));
      return row(s.start, s.end, dateCell, "수준 변화 τ", num(`${signed(s.tau, 3)}%p`), num(bound));
    }),
  ].sort((a, b) => b.dataset.from.localeCompare(a.dataset.from)); // 최근 날짜부터
}

// 변동 기록 그림. 예측 범위가 처음 생긴 날부터 그립니다 (그 전엔 넘을 기준이 없음).
function exceedFigure({ series, breaks, outliers, events, meta }, onDate) {
  const start = Math.min(series.findIndex((r) => r.hi != null), ...breaks.spans.map((s) => series.findIndex((r) => r.date >= s.start)));
  const rows = series.slice(Math.max(0, start));
  const at = (date) => rows.findIndex((r) => r.date >= date); // 쉬는 날이면 다음 거래일
  const upto = (date) => rows.findLastIndex((r) => r.date <= date);
  const nearby = (i) => events.filter((ev) => ev.date > (rows[i - 1]?.date ?? "") && ev.date <= rows[i].date).map((ev) => ev.event);

  const outs = rows.flatMap((r, i) => (r.out ? [{
    i, ratio: r.absr / r.hi,
    item: { date: r.date, label: [r.date, `|r| ${f2(r.absr)}%`, `상한 ${f2(r.hi)}%의 ${(r.absr / r.hi).toFixed(1)}배`, ...nearby(i)].join(" · ") },
  }] : []));
  const spans = breaks.spans.map((s) => ({
    from: at(s.start), to: upto(s.end), up: s.tau > 0,
    item: { date: s.peak, label: `${s.start}${s.end === s.start ? "" : ` ~ ${s.end}`} · 경보 · 수준 변화 최대 ${signed(s.tau, 3)}%p (${s.peak}) · 경보선 ±${breaks.threshold.toFixed(3)}%p` },
  })).filter((s) => s.from >= 0 && s.to >= s.from);
  const marks = events.filter((ev) => ev.date >= rows[0].date).map((ev) => ({ i: at(ev.date), ev })).filter((m) => m.i >= 0)
    .map(({ i, ev }) => ({ i, item: { date: rows[i].date, label: `${ev.date} · ${ev.event}` } }));

  const n = (share, days) => `${days}일 중 ${Math.round(share * days)}일 (${pct(share, 1)})`;
  const base = `상한 초과 · 전환 전 ${n(outliers.share_pre, outliers.n_pre)} · 전환 후 ${n(outliers.share_post, outliers.n_post)} · 변화가 없어도 5%`;
  const read = (item) => { $("read-x").textContent = item ? item.label : base; };
  const draw = () => exceedChart($("chart-x"), {
    dates: rows.map((r) => r.date), outs, spans, marks,
    vline: { i: rows.findIndex((r) => r.date === meta.reform), label: "시행일" },
    onHover: read, onPick: onDate,
  });
  read(null);
  let width = 0; // 탭이 숨어 있으면 폭이 0이라, 보일 때 처음 그려집니다
  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width === width) return;
    width = entry.contentRect.width;
    draw();
  }).observe($("fig-x"));
}

// 출처는 "출처" 대신 사이트 주소로 적어, 누르기 전에 어디인지 보이게 합니다.
const host = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "출처"; }
};

function eventRows(events) {
  return [...events].sort((a, b) => b.date.localeCompare(a.date)).map((ev) => el("tr", {},
    el("td", {}, ev.date),
    el("td", { className: "wrap" }, ev.event),
    // javascript: 같은 주소가 링크가 되지 않게 https만 엽니다
    el("td", { className: "src" }, ...(typeof ev.source === "string" && ev.source.startsWith("https://")
      ? [el("a", { href: ev.source, target: "_blank", rel: "noopener noreferrer" }, host(ev.source))] : ["—"])),
  ));
}

// 차트 2개와 표가 날짜 하나를 같이 가리킵니다. 돌려주는 select(date, reveal)로 밖에서도 날짜를 고릅니다.
function dashboard(d, onDate) {
  const byDate = new Map(d.series.map((r) => [r.date, r]));
  const lastTau = d.series.findLast((r) => r.tau != null); // 최근 59거래일은 아직 추정치가 없음
  const figure = $("fig-a");
  let range = "year";
  let selected = d.series.at(-1).date;
  let charts = [];
  let width = figure.getBoundingClientRect().width;

  const rows = () => (range === "year" ? d.series.slice(-YEAR) : d.series);
  const show = () => {
    const row = byDate.get(selected);
    charts.forEach((c) => c.highlight(selected));
    $("read-a").textContent = readA(row, d.events);
    $("read-b").textContent = readB(row, d.breaks.threshold, lastTau);
    for (const tr of $("flagged-table").tBodies[0].rows) tr.classList.toggle("on", tr.dataset.from <= selected && selected <= tr.dataset.to);
  };
  const draw = () => {
    const visible = rows();
    for (const b of document.querySelectorAll(".ranges button")) b.setAttribute("aria-pressed", String(b.dataset.range === range));
    charts = [
      lineChart($("chart-a"), { ...chartA(visible, d), onPick: (date) => select(date) }),
      lineChart($("chart-b"), { ...chartB(visible, d), onPick: (date) => select(date) }),
    ];
    show();
  };
  function select(date, reveal = false) {
    if (!byDate.has(date) || (date === selected && !reveal)) return;
    selected = date;
    if (date < rows()[0].date) { range = "all"; draw(); } else show();
    if (reveal) figure.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  fillTable($("flagged-table"), ["거래일", "지표", "관측값", "기준값"], flaggedRows(d, onDate), "기준을 넘어선 거래일이 없습니다.");
  fillTable($("events"), ["날짜", "주요 사건", "출처"], eventRows(d.events), "등록된 사건이 없습니다.");
  for (const b of document.querySelectorAll(".ranges button")) b.onclick = () => { range = b.dataset.range; draw(); };
  draw();
  new ResizeObserver(([entry]) => { // 폭이 바뀔 때만 다시 그립니다
    if (entry.contentRect.width === width) return;
    width = entry.contentRect.width;
    draw();
  }).observe(figure);
  return select;
}

// 탭은 주소 끝의 #이름으로 고릅니다 (뒤로 가기가 됨). 돌려주는 함수로 탭을 엽니다.
function tabs(room) {
  const show = () => {
    const name = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : TABS[0];
    for (const t of TABS) $(`p-${t}`).hidden = t !== name;
    for (const a of document.querySelectorAll(".tabs a")) {
      if (a.hash === `#${name}`) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    room.setActive(name === "talk"); // 방은 보일 때만 움직임
  };
  addEventListener("hashchange", show);
  show();
  return (name) => {
    location.hash = name;
    show();
  };
}

async function main() {
  const url = new URLSearchParams(location.search).has("sample") ? "feed/sample.json" : "feed/dashboard.json";
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${url}을 불러오지 못했습니다 (HTTP ${res.status}).`);
  const d = await res.json();

  const errors = validate(d);
  if (errors.length) throw new Error(`자료 형식이 맞지 않습니다: ${errors[0]}${errors.length > 1 ? ` (외 ${errors.length - 1}건)` : ""}`);

  const idle = Date.now() - Date.parse(d.meta.generated_at);
  if (d.meta.sample) banner("info", "예시 자료입니다. 숫자와 사건은 실제가 아닙니다.");
  else if (idle > STALE_MS) banner("warn", `${Math.floor(idle / 86400000)}일째 갱신 없음 (마지막 ${d.meta.generated_at.slice(0, 10)}). python 04_live.py로 다시 받으세요.`);

  $("page").hidden = false; // 차트가 폭을 재야 하므로 그리기 전에 보이게 합니다
  renderHero(d);
  renderCaptions(d);
  // 표·토의·말풍선의 날짜를 누르면 매일 점검 탭으로 가서 그날을 보여 줍니다.
  const openDate = (date) => { openTab("daily"); select(date, true); };
  const select = dashboard(d, openDate);
  exceedFigure(d, openDate);
  renderTalk(d, openDate);
  const room = mountRoom($("room"), { play: $("play"), next: $("next"), progress: $("progress") }, d, openDate);
  const openTab = tabs(room);
}

// 실패하면 예시 자료로 몰래 바꾸지 않고, 본문 자리에 이유를 적습니다.
main()
  .catch((err) => {
    $("page").hidden = true;
    banner("error", `페이지를 열지 못했습니다. ${err.message}`);
  })
  .finally(() => $("loading").remove());
