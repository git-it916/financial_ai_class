import { lineChart } from "./chart.js";
import { validate } from "./contract.js";
import { dateLink, el } from "./dom.js";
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
  const body = rows.length ? rows : [el("tr", {}, el("td", { colSpan: head.length }, emptyText))];
  table.replaceChildren(
    el("thead", {}, el("tr", {}, ...head.map((h) => el("th", { scope: "col" }, h)))),
    el("tbody", {}, ...body),
  );
}

// 결론 문장은 result.md에서 옮긴 것입니다. paper 값이 바뀌면 문장도 손으로 다시 봐야 합니다.
function renderHero({ paper }) {
  const stat = (value, qualifier, label) =>
    el("div", {}, el("dt", {}, label), el("dd", {}, value, el("small", {}, qualifier)));
  $("why").textContent = `새로 열린 새벽 시간은 원래 하루 변동의 ${pct(paper.gap_share)}만 생기던 조용한 시간이었습니다.`;
  $("stats").replaceChildren(
    stat(`${signed(paper.tau, 3)}%p`, `p = ${f2(paper.tau_p)}`, "시행일 전후 하루 변동의 수준 변화"),
    stat(pct(paper.gap_share), `시간 길이로는 ${pct(paper.clock_share)}`, "새로 열린 시간에 생기던 변동"),
  );
}

function renderTalk({ talk, agents, events }, onDate) {
  const agentOf = Object.fromEntries(agents.map((a) => [a.id, a]));
  const eventOf = Object.fromEntries(events.map((ev) => [ev.id, ev]));
  $("talk-result").hidden = !talk;
  if (!talk) {
    $("talk-note").textContent = "오늘은 토의가 없습니다.";
    return;
  }
  $("talk-note").textContent = `LLM 에이전트 ${agents.length}명이 ${talk.date}까지의 자료로 나눈 토의입니다.`;

  const overall = talk.messages.filter((m) => m.about === "overall");
  const dates = [...new Set(talk.messages.map((m) => m.date).filter(Boolean))].sort().reverse();
  const cited = [...new Set(talk.messages.flatMap((m) => m.event_ids))].map((id) => eventOf[id]);
  $("summary").replaceChildren(
    ...(overall.length ? overall.map((m) => el("p", {}, m.text)) : [el("p", { className: "muted" }, "종합 발언이 없습니다.")]),
    ...(dates.length ? [el("p", { className: "muted" }, "짚은 날: ", ...dates.flatMap((day, i) => [...(i ? [", "] : []), dateLink(day, onDate)]))] : []),
    ...(cited.length ? [el("p", { className: "muted" }, `인용한 사건: ${cited.map((ev) => `${ev.date} ${ev.event}`).join(" / ")}`)] : []),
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
    ? "이날은 예보 범위가 없습니다."
    : `예보 범위(${f2(last.lo)}~${f2(last.hi)}%)를 ${last.out ? "넘었습니다" : "넘지 않았습니다"}.`;
  $("daily-lead").textContent = `최근 거래일 ${last.date}의 하루 변동은 ${f2(last.absr)}%이고, ${verdict} (${meta.generated_at.slice(0, 10)} 갱신)`;
  $("cap-a").textContent = `평소에도 20일에 하루쯤은 범위를 넘습니다. 넘은 날의 비율은 전환 전 ${outliers.n_pre}일 중 ${pct(outliers.share_pre, 1)}, 전환 후 ${outliers.n_post}일 중 ${pct(outliers.share_post, 1)}입니다.`;
  const over = Math.abs(breaks.reform_tau) > breaks.threshold;
  $("cap-b").textContent = `경보선 ±${f2(breaks.threshold)}%p는 전환 전 날짜의 ${pct(breaks.false_alarm)}가 넘도록 잡았습니다. `
    + `시행일 ${meta.reform}의 τ는 ${signed(breaks.reform_tau, 3)}%p로 경보선 ${over ? "밖" : "안"}입니다. 최근 59거래일은 아직 계산할 수 없습니다.`;
}

function chartA(rows, { events, meta }) {
  return {
    dates: rows.map((r) => r.date),
    ys: rows.map((r) => r.absr),
    band: { lo: rows.map((r) => r.lo ?? null), hi: rows.map((r) => r.hi ?? null) },
    dots: rows.flatMap((r, i) => (r.out ? [i] : [])),
    // 사건이 쉬는 날에 있으면 바로 다음 거래일에 표시합니다
    marks: events.filter((ev) => ev.date >= rows[0].date).map((ev) => rows.findIndex((r) => r.date >= ev.date)).filter((i) => i >= 0),
    vline: { i: rows.findIndex((r) => r.date === meta.reform), label: "Reform" },
  };
}

function chartB(rows, { breaks, meta }) {
  const tau = rows.map((r) => r.tau ?? null);
  const known = tau.findLastIndex((v) => v != null);
  const flagged = breaks.spans
    .map((s) => ({ from: rows.findIndex((r) => r.date >= s.start), to: rows.findLastIndex((r) => r.date <= s.end), kind: "flag" }))
    .filter((z) => z.from >= 0 && z.to >= z.from);
  const pending = known >= 0 && known < rows.length - 1 ? [{ from: known + 1, to: rows.length - 1, kind: "pending", label: "pending" }] : [];
  return {
    dates: rows.map((r) => r.date),
    ys: tau,
    zones: [...flagged, ...pending],
    hlines: [breaks.threshold, -breaks.threshold],
    vline: { i: rows.findIndex((r) => r.date === meta.reform), label: "Reform" },
  };
}

function readA(row, events) {
  return [
    row.date,
    `|r| ${f2(row.absr)}%`,
    row.hi == null ? "no band" : `band ${f2(row.lo)}–${f2(row.hi)}%`,
    ...(row.out ? ["above band"] : []),
    ...events.filter((ev) => ev.date === row.date).map((ev) => ev.event),
  ].join(" · ");
}

function readB(row, threshold) {
  if (row.tau == null) return `${row.date} · τ pending`;
  return `${row.date} · τ ${signed(row.tau, 3)}%p${Math.abs(row.tau) > threshold ? " · above threshold" : ""}`;
}

function flaggedRows({ series, breaks }, onDate) {
  const pick = (date) => dateLink(date, onDate);
  const row = (from, to, ...cells) => {
    const tr = el("tr", {}, ...cells.map((c) => (c instanceof Node ? c : el("td", {}, c))));
    Object.assign(tr.dataset, { from, to });
    return tr;
  };
  return [
    ...series.filter((r) => r.out).map((r) =>
      row(r.date, r.date, "범위 넘음", el("td", {}, pick(r.date)), `하루 변동 ${f2(r.absr)}%`, `범위 상한 ${f2(r.hi)}%`)),
    ...breaks.spans.map((s) => (s.start === s.end
      ? row(s.start, s.end, "경보선 넘음", el("td", {}, pick(s.start)), `수준 변화 ${signed(s.tau, 2)}%p`, `경보선 ±${f2(breaks.threshold)}%p`)
      : row(s.start, s.end, "경보선 넘음", `${s.start} ~ ${s.end}`,
          el("td", {}, `수준 변화 ${signed(s.tau, 2)}%p (`, pick(s.peak), "에 가장 큼)"), `경보선 ±${f2(breaks.threshold)}%p`))),
  ].sort((a, b) => b.dataset.from.localeCompare(a.dataset.from)); // 최근 날짜부터
}

function eventRows(events) {
  return [...events].sort((a, b) => b.date.localeCompare(a.date)).map((ev) => el("tr", {},
    el("td", {}, ev.date),
    el("td", { className: "wrap" }, ev.event),
    // javascript: 같은 주소가 링크가 되지 않게 https만 엽니다
    el("td", {}, ...(typeof ev.source === "string" && ev.source.startsWith("https://")
      ? [el("a", { href: ev.source, target: "_blank", rel: "noopener noreferrer" }, "출처")] : [])),
  ));
}

// 차트 2개와 표가 날짜 하나를 같이 가리킵니다. 돌려주는 select(date, reveal)로 밖에서도 날짜를 고릅니다.
function dashboard(d, onDate) {
  const byDate = new Map(d.series.map((r) => [r.date, r]));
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
    $("read-b").textContent = readB(row, d.breaks.threshold);
    for (const tr of $("flagged").tBodies[0].rows) tr.classList.toggle("on", tr.dataset.from <= selected && selected <= tr.dataset.to);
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

  fillTable($("flagged"), ["종류", "날짜", "값", "기준"], flaggedRows(d, onDate), "살펴볼 날이 없습니다.");
  fillTable($("events"), ["날짜", "사건", "출처"], eventRows(d.events), "사건 달력이 비어 있습니다.");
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

  if (d.meta.sample) banner("info", "예시 자료입니다.");
  else if (Date.now() - Date.parse(d.meta.generated_at) > STALE_MS) banner("warn", `갱신이 멈췄습니다 (마지막: ${d.meta.generated_at.slice(0, 10)}).`);

  $("page").hidden = false; // 차트가 폭을 재야 하므로 그리기 전에 보이게 합니다
  renderHero(d);
  renderCaptions(d);
  // 표·토의·말풍선의 날짜를 누르면 매일 점검 탭으로 가서 그날을 보여 줍니다.
  const openDate = (date) => { openTab("daily"); select(date, true); };
  const select = dashboard(d, openDate);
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
