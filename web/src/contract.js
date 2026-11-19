// dashboard.json (schema 1) 약속. 규칙은 여기 한 벌만 둡니다 (백엔드가 내보낸 파일도 이 함수로 확인).
const ABOUT = ["data", "day", "break", "event", "overall"];
const TEXT_MAX = 160; // 대사 창 한 장에 들어가는 길이
const NUMBERS = {
  paper: ["tau", "tau_p", "gap_share", "clock_share"],
  breaks: ["threshold", "false_alarm", "reform_tau"],
  outliers: ["share_pre", "share_post", "n_pre", "n_post"],
};
// 화면에서 %로 바꿔 보이는 값. 백엔드가 14(퍼센트)로 보내면 1400%가 되므로 0~1만 받습니다.
const RATIOS = [["paper", "tau_p"], ["paper", "gap_share"], ["paper", "clock_share"],
                ["breaks", "false_alarm"], ["outliers", "share_pre"], ["outliers", "share_post"]];

const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
// 갱신 시각은 한국 시각으로 받습니다. 화면이 앞 10글자를 날짜로 쓰기 때문입니다.
const isStamp = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+\+09:00$/.test(s) && !Number.isNaN(Date.parse(s));

// series 한 줄의 오류 문장. 없으면 null.
function rowError(r, prev) {
  if (!isDate(r?.date)) return "date가 날짜가 아닙니다";
  if (prev && !(prev.date < r.date)) return `날짜가 오름차순이 아닙니다 (${r.date})`;
  if (!isNum(r.close) || !isNum(r.absr)) return `close·absr가 숫자가 아닙니다 (${r.date})`;
  if (["lo", "hi", "tau"].some((k) => r[k] != null && !isNum(r[k]))) return `lo·hi·tau는 숫자이거나 null입니다 (${r.date})`;
  if ((r.lo == null) !== (r.hi == null)) return `lo·hi는 둘 다 있거나 둘 다 null입니다 (${r.date})`;
  if (r.lo != null && r.lo > r.hi) return `lo가 hi보다 큽니다 (${r.date})`;
  if (typeof r.out !== "boolean" || (r.out && r.hi == null)) return `out은 true/false이고, true면 hi가 있어야 합니다 (${r.date})`;
  return null;
}

// 토의 하나의 오류 문장들.
function talkErrors(talk, agentIds, dates, eventIds) {
  if (!isDate(talk?.date) || !Array.isArray(talk.messages)) return ["talk: date와 messages가 올바르지 않습니다"];
  return talk.messages.flatMap((msg, i) => {
    const m = msg ?? {};
    const at = `talk.messages[${i}]`;
    const e = [];
    if (!agentIds.has(m.speaker)) e.push(`${at}.speaker: 모르는 화자 "${m.speaker}"`);
    if (!ABOUT.includes(m.about)) e.push(`${at}.about: 모르는 값 "${m.about}"`);
    if (m.about === "day" && !dates.has(m.date)) e.push(`${at}.date: 자료에 없는 날짜 "${m.date}"`);
    else if (m.date != null && !isDate(m.date)) e.push(`${at}.date: 날짜가 아닙니다 "${m.date}"`);
    if (!Array.isArray(m.event_ids)) e.push(`${at}.event_ids가 배열이 아닙니다`);
    else for (const id of m.event_ids) if (!eventIds.has(id)) e.push(`${at}.event_ids: 달력에 없는 사건 "${id}"`);
    if (typeof m.text !== "string" || !m.text.trim() || m.text.length > TEXT_MAX) e.push(`${at}.text: 1~${TEXT_MAX}자여야 합니다`);
    return e;
  });
}

/**
 * 약속을 어긴 곳마다 한 문장. 빈 배열이면 통과. 무엇이 들어와도 던지지 않습니다.
 * @param {unknown} d 받아 온 JSON
 * @returns {string[]}
 */
export function validate(d) {
  if (d?.meta?.schema !== 1) return ["meta.schema가 1이 아닙니다"];
  const e = [];
  if (!isDate(d.meta.asof) || !isDate(d.meta.reform)) e.push("meta: asof·reform이 날짜가 아닙니다");
  if (!isStamp(d.meta.generated_at)) e.push("meta.generated_at: 2026-11-16T08:10:00+09:00 꼴이어야 합니다");
  if (typeof d.meta.sample !== "boolean") e.push("meta.sample이 true/false가 아닙니다");
  for (const [name, keys] of Object.entries(NUMBERS)) {
    const bad = keys.filter((k) => !isNum(d[name]?.[k]));
    if (bad.length) e.push(`${name}: 숫자가 아닌 값 (${bad.join(", ")})`);
  }
  const off = RATIOS.filter(([name, k]) => isNum(d[name]?.[k]) && (d[name][k] < 0 || d[name][k] > 1));
  if (off.length) e.push(`비율은 0~1이어야 합니다 (${off.map((p) => p.join(".")).join(", ")})`);

  const series = Array.isArray(d.series) ? d.series : [];
  if (!series.length) e.push("series가 비어 있습니다");
  for (let i = 0; i < series.length; i++) {
    const msg = rowError(series[i], series[i - 1]);
    if (msg) { e.push(`series[${i}]: ${msg}`); break; } // 첫 줄만 알립니다
  }
  if (series.length && series.at(-1)?.date !== d.meta.asof) e.push("meta.asof가 series 마지막 날짜와 다릅니다");

  const spans = d.breaks?.spans;
  if (!Array.isArray(spans) || spans.some((s) => !isDate(s?.start) || !isDate(s.end) || !isDate(s.peak) || !isNum(s.tau) || s.start > s.end))
    e.push("breaks.spans: start·end·peak·tau가 올바르지 않습니다");

  const eventIds = new Set();
  if (!Array.isArray(d.events)) e.push("events가 배열이 아닙니다");
  else for (const [i, ev] of d.events.entries()) {
    if (typeof ev?.id !== "string" || !isDate(ev.date) || typeof ev.event !== "string")
      e.push(`events[${i}]: id·date·event가 올바르지 않습니다`);
    else if (eventIds.has(ev.id)) e.push(`events[${i}]: id "${ev.id}"가 겹칩니다`);
    else eventIds.add(ev.id);
  }

  const agents = Array.isArray(d.agents) ? d.agents : [];
  if (!agents.length || agents.some((a) => typeof a?.id !== "string" || typeof a.name !== "string"))
    e.push("agents: id·name이 있는 배열이어야 합니다");
  if (!Array.isArray(d.archive) || !d.archive.every(isDate)) e.push("archive: 날짜 배열이어야 합니다");

  if (d.talk != null)
    e.push(...talkErrors(d.talk, new Set(agents.map((a) => a?.id)), new Set(series.map((r) => r?.date)), eventIds));
  return e;
}
