// node --test web/test.js
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { bandD, monthTicks, niceTicks, pathD } from "./src/chart.js";
import { validate } from "./src/contract.js";
import { ANCHORS, HOMES, advance, arrived, bfs, isWalkable, makeWorld, sendTo, stepWorld, teleport } from "./src/sim.js";

const sample = JSON.parse(readFileSync(new URL("./feed/sample.json", import.meta.url), "utf8"));
const withMsg = (patch) => ({
  ...sample,
  talk: { ...sample.talk, messages: [{ ...sample.talk.messages[0], ...patch }, ...sample.talk.messages.slice(1)] },
});
const withRow = (i, patch) => ({ ...sample, series: sample.series.with(i, { ...sample.series.at(i), ...patch }) });
const withMeta = (patch) => ({ ...sample, meta: { ...sample.meta, ...patch } });

test("예시 자료는 약속을 지킨다", () => assert.deepEqual(validate(sample), []));
const real = new URL("./feed/dashboard.json", import.meta.url);
test("04_live.py가 내보낸 파일도 약속을 지킨다", { skip: !existsSync(real) }, () =>
  assert.deepEqual(validate(JSON.parse(readFileSync(real, "utf8"))), []));
test("예시 자료는 about 다섯 종류를 모두 쓴다", () =>
  assert.equal(new Set(sample.talk.messages.map((m) => m.about)).size, 5));
test("토의가 없어도, 대사가 꼭 160자여도 통과", () => {
  assert.deepEqual(validate({ ...sample, talk: null }), []);
  assert.deepEqual(validate(withMsg({ text: "가".repeat(160) })), []);
});
test("무엇이 들어와도 던지지 않는다", () => {
  for (const junk of [null, 1, "x", [], {}, { meta: { schema: 1 } }, { ...sample, series: [null] }, { ...sample, talk: { date: "2026-08-17", messages: [null] } }])
    assert.ok(validate(junk).length > 0);
});

// 어긴 자료 → 첫 오류 문장에 들어 있어야 할 말
const broken = {
  "schema가 다름": [withMeta({ schema: 2 }), /schema/],
  "갱신 시각에 시간대가 없음": [withMeta({ generated_at: "2026-08-17T08:10:00" }), /generated_at/],
  "기준일이 마지막 날짜와 다름": [withMeta({ asof: "2026-08-13" }), /asof/],
  "비율을 퍼센트로 보냄": [{ ...sample, paper: { ...sample.paper, gap_share: 14 } }, /paper\.gap_share/],
  "숫자가 빠짐": [{ ...sample, breaks: { ...sample.breaks, threshold: null } }, /breaks.*threshold/],
  "자료가 비어 있음": [{ ...sample, series: [] }, /series/],
  "날짜가 거꾸로": [{ ...sample, series: sample.series.toReversed() }, /series/],
  "lo가 hi보다 큼": [withRow(5, { lo: 1, hi: 0.5 }), /series\[5\]/],
  "hi만 비어 있음": [withRow(5, { hi: null }), /lo·hi/],
  "범위가 없는데 out": [withRow(0, { out: true }), /out/],
  "out이 0/1": [withRow(5, { out: 0 }), /out/],
  "구간의 끝이 시작보다 앞": [{ ...sample, breaks: { ...sample.breaks, spans: [{ ...sample.breaks.spans[0], end: "2026-06-01" }] } }, /spans/],
  "사건 id가 겹침": [{ ...sample, events: [...sample.events, sample.events[0]] }, /events/],
  "에이전트가 없음": [{ ...sample, agents: [], talk: null }, /agents/],
  "모르는 화자": [withMsg({ speaker: "nobody" }), /speaker/],
  "모르는 about": [withMsg({ about: "gossip" }), /about/],
  "day인데 자료에 없는 날짜": [withMsg({ about: "day", date: "1999-01-01" }), /date/],
  "달력에 없는 사건": [withMsg({ event_ids: ["e999"] }), /event_ids/],
  "161자 대사": [withMsg({ text: "가".repeat(161) }), /text/],
  "공백뿐인 대사": [withMsg({ text: "  " }), /text/],
};
for (const [name, [data, expected]] of Object.entries(broken))
  test(`약속 위반: ${name}`, () => assert.match(validate(data)[0], expected));

test("선은 null에서 끊긴다", () => assert.equal(pathD([0, 1, 2, 3], [1, null, 2, 3]).match(/M/g).length, 2));
test("띠는 값이 있는 구간마다 닫힌다", () =>
  assert.equal(bandD([0, 1, 2, 3, 4], [0, 0, null, 0, 0], [1, 1, null, 1, 1]).match(/Z/g).length, 2));
test("y 눈금은 자료를 덮고 0을 지난다", () => {
  assert.deepEqual(niceTicks(0, 1.12), [0, 0.5, 1, 1.5]);
  assert.deepEqual(niceTicks(-0.31, 0.36), [-0.4, -0.2, 0, 0.2, 0.4]);
  assert.deepEqual(niceTicks(0, 0), [0, 0.5, 1]);
});
test("x 눈금은 달이 바뀌는 날에 서고, 자리가 모자라면 솎는다", () => {
  const dates = ["2026-06-29", "2026-06-30", "2026-07-01", "2026-07-02", "2026-08-03"];
  assert.deepEqual(monthTicks(dates, 5).map((t) => t.i), [2, 4]);
  assert.deepEqual(monthTicks(dates, 1), [{ i: 2, year: "2026", month: 7 }]);
});

test("말하는 자리와 집은 모두 바닥", () => {
  for (const p of [...Object.values(ANCHORS), ...Object.values(HOMES)]) assert.ok(isWalkable(p.x, p.y), JSON.stringify(p));
});
test("길은 바닥으로만 이어진다", () => {
  const p = bfs({ x: 2, y: 3 }, { x: 15, y: 2 });
  assert.ok(p.every((s) => isWalkable(s.x, s.y)));
  assert.deepEqual(p.at(-1), { x: 15, y: 2 });
});
test("탁자로는 못 간다", () => assert.equal(bfs({ x: 2, y: 3 }, { x: 8, y: 5 }), null));
test("막힌 칸은 돌아간다", () => {
  const p = bfs({ x: 2, y: 4 }, { x: 4, y: 4 }, new Set(["3,4"]));
  assert.ok(p && !p.some((s) => s.x === 3 && s.y === 4));
});
test("말할 사람은 자리에 도착한다", () => {
  let w = sendTo(makeWorld(Object.keys(HOMES)), "historian", ANCHORS.event);
  for (let k = 0; k < 200 && !arrived(w, "historian"); k++) w = stepWorld(w, 50, () => 0.5);
  const h = w.npcs.find((n) => n.id === "historian");
  assert.deepEqual({ x: h.x, y: h.y }, ANCHORS.event);
});
test("오래 돌아다녀도 겹치거나 벽에 들어가지 않는다", () => {
  let seed = 1;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const ids = Object.keys(HOMES);
  const abouts = Object.keys(ANCHORS);
  let w = makeWorld(ids);
  for (let k = 0; k < 4000; k++) {
    if (k % 150 === 0) w = sendTo(w, ids[(k / 150) % 5], ANCHORS[abouts[(k / 150) % 5]]);
    if (k % 450 === 449) w = teleport(w, w.speaker);
    w = stepWorld(w, 40, rand);
    const tiles = w.npcs.map((n) => `${n.x},${n.y}`);
    assert.ok(w.npcs.every((n) => isWalkable(n.x, n.y)), `벽 ${k}`);
    assert.equal(new Set(tiles).size, tiles.length, `겹침 ${k}`);
  }
});

const s0 = { i: -1, phase: "idle", playing: false };
test("메시지가 없으면 바로 끝", () => assert.equal(advance(s0, "play", 0).phase, "done"));
test("한 메시지의 순서", () => {
  let s = advance(s0, "play", 2);
  assert.deepEqual(s, { i: 0, phase: "walk", playing: true });
  s = advance(s, "arrived", 2);
  assert.equal(s.phase, "type");
  s = advance(s, "typed", 2);
  assert.equal(s.phase, "hold");
  s = advance(s, "held", 2);
  assert.deepEqual(s, { i: 1, phase: "walk", playing: true });
});
test("마지막 뒤에는 done, 다시 누르면 처음부터", () => {
  const done = advance({ i: 1, phase: "hold", playing: true }, "held", 2);
  assert.deepEqual(done, { i: 2, phase: "done", playing: false });
  assert.deepEqual(advance(done, "play", 2), { i: 0, phase: "walk", playing: true });
});
test("멈춘 동안 arrived는 무시하고 건너뛰기는 받는다", () => {
  const p = { i: 0, phase: "walk", playing: false };
  assert.equal(advance(p, "arrived", 2), p);
  assert.deepEqual(advance(p, "skip", 2), { i: 0, phase: "type", playing: false });
});
