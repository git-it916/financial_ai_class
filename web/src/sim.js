// 연구실 방의 규칙: 지도, 길찾기, 돌아다니기, 토의 재생 순서. DOM 없이 node --test로 점검합니다.

// # 벽  . 바닥  A·B·C 차트판·달력 (벽에 걸림)  S 자료 서버  T 탁자  P 화분
export const MAP = [
  "####################",
  "###AA####BB####CC###",
  "#S.................#",
  "#S.................#",
  "#..................#",
  "#......TTTTTT....P.#",
  "#......TTTTTT......#",
  "#..................#",
  "#P.................#",
  "#..................#",
  "#.................P#",
  "####################",
];
export const STEP_MS = 250; // 한 칸 걷는 시간
// 말할 때 서는 칸: 자료는 서버 앞, 하루 변동은 A판, 수준 변화는 B판, 사건은 달력 앞, 종합은 탁자 앞
export const ANCHORS = { data: { x: 2, y: 3 }, day: { x: 4, y: 2 }, break: { x: 9, y: 2 }, event: { x: 15, y: 2 }, overall: { x: 9, y: 7 } };
export const HOMES = { collector: { x: 3, y: 4 }, detector: { x: 5, y: 3 }, historian: { x: 14, y: 3 }, skeptic: { x: 14, y: 8 }, chair: { x: 9, y: 8 } };
const ROAM = 4; // 자기 자리에서 이만큼 안에서 돌아다님
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const key = (p) => `${p.x},${p.y}`;
const same = (a, b) => a.x === b.x && a.y === b.y;
export const isWalkable = (x, y) => MAP[y]?.[x] === ".";

// 출발 칸은 빼고 도착 칸은 넣은 경로. 못 가면 null. blocked는 "x,y" 집합.
export function bfs(from, to, blocked = new Set()) {
  if (same(from, to)) return [];
  const prev = new Map([[key(from), from]]);
  const queue = [from];
  for (const p of queue) {
    for (const [dx, dy] of DIRS) {
      const q = { x: p.x + dx, y: p.y + dy };
      if (prev.has(key(q)) || !isWalkable(q.x, q.y) || blocked.has(key(q))) continue;
      prev.set(key(q), p);
      if (same(q, to)) {
        const path = [];
        for (let s = q; s !== from; s = prev.get(key(s))) path.unshift({ x: s.x, y: s.y });
        return path;
      }
      queue.push(q);
    }
  }
  return null;
}

export function nearestFree(p, taken) {
  const seen = new Set([key(p)]);
  const queue = [p];
  for (const q of queue) {
    if (isWalkable(q.x, q.y) && !taken.has(key(q))) return { x: q.x, y: q.y };
    for (const [dx, dy] of DIRS) {
      const r = { x: q.x + dx, y: q.y + dy };
      if (!seen.has(key(r)) && isWalkable(r.x, r.y)) { seen.add(key(r)); queue.push(r); }
    }
  }
  return null;
}

// 다른 캐릭터가 서 있거나 들어가는 중인 칸
function occupied(npcs, except) {
  const s = new Set();
  for (const n of npcs) {
    if (n.id === except) continue;
    s.add(key(n));
    if (n.t > 0) s.add(key(n.path[0]));
  }
  return s;
}
// 다른 캐릭터가 가려는 칸
const destinations = (npcs, except) =>
  new Set(npcs.filter((n) => n.id !== except && n.path.length).map((n) => key(n.path.at(-1))));

/** npc = {id, x, y, home, path, t, waitMs}. x·y는 지금 칸이고, t > 0이면 path[0]으로 가는 중입니다. */
export function makeWorld(ids) {
  const npcs = [];
  for (const id of ids) {
    const home = nearestFree(HOMES[id] ?? { x: 9, y: 9 }, occupied(npcs));
    npcs.push({ id, x: home.x, y: home.y, home, path: [], t: 0, waitMs: 0 });
  }
  return { npcs, speaker: null };
}

function wander(n, rand, taken) {
  for (let k = 0; k < 8; k++) {
    const to = { x: n.home.x + Math.round((rand() * 2 - 1) * ROAM), y: n.home.y + Math.round((rand() * 2 - 1) * ROAM) };
    if (same(to, n) || !isWalkable(to.x, to.y) || taken.has(key(to))) continue;
    const path = bfs(n, to, taken);
    if (path) return { ...n, path };
  }
  return { ...n, waitMs: 500 };
}

function stepNpc(n, dt, rand, npcs, isSpeaker) {
  if (n.waitMs > 0) return { ...n, waitMs: Math.max(0, n.waitMs - dt) };
  if (!n.path.length) {
    if (isSpeaker) return n; // 말하는 사람은 자리에 서 있음
    return wander(n, rand, new Set([...occupied(npcs, n.id), ...destinations(npcs, n.id)]));
  }
  const next = n.path[0];
  if (n.t === 0) {
    const here = occupied(npcs, n.id);
    if (here.has(key(next))) { // 막혔으면 잠깐 기다렸다가 길을 다시 찾음. 말하는 사람은 길을 버리지 않음
      const path = bfs(n, n.path.at(-1), here);
      return { ...n, waitMs: 300, path: path ?? (isSpeaker ? n.path : []) };
    }
  }
  const t = n.t + dt;
  if (t < STEP_MS) return { ...n, t };
  const rest = n.path.length === 1 && !isSpeaker ? 1000 + rand() * 2000 : 0; // 도착하면 1~3초 쉼
  return { ...n, x: next.x, y: next.y, path: n.path.slice(1), t: 0, waitMs: rest };
}

// rand를 밖에서 받아 점검 결과가 매번 같게 합니다.
export function stepWorld(world, dtMs, rand) {
  const npcs = [...world.npcs];
  for (let i = 0; i < npcs.length; i++) npcs[i] = stepNpc(npcs[i], dtMs, rand, npcs, npcs[i].id === world.speaker);
  return { ...world, npcs };
}

export function sendTo(world, id, to) {
  const npcs = world.npcs.map((n) => {
    if (n.id !== id) return n;
    const goal = nearestFree(to, new Set([...occupied(world.npcs, id), ...destinations(world.npcs, id)]));
    if (n.t > 0) return { ...n, waitMs: 0, path: [n.path[0], ...(bfs(n.path[0], goal) ?? [])] };
    return { ...n, waitMs: 0, path: bfs(n, goal) ?? [] };
  });
  return { ...world, npcs, speaker: id };
}

// 건너뛰기와 움직임 줄이기 설정에서 씀
export function teleport(world, id) {
  const npcs = world.npcs.map((n) => {
    if (n.id !== id || !n.path.length) return n;
    const spot = nearestFree(n.path.at(-1), occupied(world.npcs, id));
    return { ...n, x: spot.x, y: spot.y, path: [], t: 0, waitMs: 0 };
  });
  return { ...world, npcs };
}

export const release = (world) => ({ ...world, speaker: null });
export const arrived = (world, id) => !world.npcs.find((n) => n.id === id)?.path.length;

const FINISH = { walk: "arrived", type: "typed", hold: "held" };
const NEXT = { walk: "type", type: "hold" };

// 재생 상태 pb = {i, phase, playing}, 시작은 {i: -1, phase: "idle", playing: false}.
// 메시지마다 walk(자리로) → type(한 글자씩) → hold(읽을 시간), 마지막 뒤는 done.
export function advance(pb, event, n) {
  const start = (i) => (i < n ? { i, phase: "walk", playing: true } : { i: n, phase: "done", playing: false });
  if (event === "play") return pb.phase === "idle" || pb.phase === "done" ? start(0) : { ...pb, playing: true };
  if (event === "pause") return { ...pb, playing: false };
  if (pb.phase === "idle" || pb.phase === "done") return pb;
  if (event !== "skip" && !(pb.playing && event === FINISH[pb.phase])) return pb; // 멈춘 동안에는 건너뛰기만 받음
  if (pb.phase !== "hold") return { ...pb, phase: NEXT[pb.phase] };
  const next = start(pb.i + 1);
  return next.phase === "done" ? next : { ...next, playing: pb.playing };
}
