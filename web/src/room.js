// 연구실 방. 방과 캐릭터는 캔버스에 fillRect로 그리고, 이름표와 말풍선은 그 위에 HTML로 얹습니다.
import { dateLink, el } from "./dom.js";
import { ANCHORS, MAP, STEP_MS, advance, arrived, makeWorld, release, sendTo, stepWorld, teleport } from "./sim.js";

// 옷 색은 논문 그림 색과 같고, 머리 색으로 한 번 더 구별합니다.
export const COLORS = { collector: "#2471A3", detector: "#C0392B", historian: "#7D3C98", skeptic: "#8C8C8C", chair: "#4D4D4D" };
const HAIR = { collector: "#6b4a2f", detector: "#2f2a28", historian: "#a0522d", skeptic: "#5b5b5b", chair: "#d2a73c" };
const TILE = 16;
const W = 320;
const H = 192;
const MAX_SCALE = 3;
const CHARS_PER_MS = 30 / 1000; // 1초에 30자
const holdMs = (text) => 1200 + 40 * text.length; // 읽을 시간

// 16 × 16 캐릭터. k 테두리, h 머리, s 피부, e 눈, p 볼, c 옷, f 신발
const FRONT = [
  "................",
  ".....kkkkkk.....",
  "....khhhhhhk....",
  "...khhhhhhhhk...",
  "..khhhhhhhhhhk..",
  "..khsssssssshk..",
  "..kssssssssssk..",
  "..kssessssessk..",
  "..kpsessssespk..",
  "..ksssskkssssk..",
  "...kssssssssk...",
  "...kcccccccck...",
  "..ksccccccccsk..",
  "...kcccccccck...",
  "....kffkkffk....",
  "....kkk..kkk....",
];
const BACK = FRONT.map((row, y) => (y >= 5 && y <= 9 ? "..khhhhhhhhhhk.." : y === 10 ? "...khhhhhhhhk..." : row));
const STEP = ["...kffk..kffk...", "...kkk....kkk..."]; // 걸음 두 번째 장의 다리
const PIX = { k: "#3b3330", s: "#f7d9b9", e: "#2b2420", p: "#f3a6a0", f: "#5a4d48" };

const sprites = new Map();
function sprite(id, up, step) {
  const name = `${id}|${up}|${step}`;
  if (!sprites.has(name)) {
    const rows = (up ? BACK : FRONT).map((row, y) => (step && y >= 14 ? STEP[y - 14] : row));
    const ink = { ...PIX, h: HAIR[id] ?? HAIR.collector, c: COLORS[id] ?? COLORS.skeptic };
    const c = Object.assign(document.createElement("canvas"), { width: TILE, height: TILE });
    const g = c.getContext("2d");
    rows.forEach((row, y) => [...row].forEach((ch, x) => {
      if (!ink[ch]) return;
      g.fillStyle = ink[ch];
      g.fillRect(x, y, 1, 1);
    }));
    sprites.set(name, c);
  }
  return sprites.get(name);
}

// 움직이지 않는 방은 한 번만 그려 둡니다.
function paintRoom() {
  const c = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const g = c.getContext("2d");
  const r = (color, x, y, w, h) => { g.fillStyle = color; g.fillRect(x, y, w, h); };

  MAP.forEach((row, y) => [...row].forEach((ch, x) => {
    const [X, Y] = [x * TILE, y * TILE];
    if (y < 2 && ch !== ".") { r("#ddd3c4", X, Y, TILE, TILE); r("#d5cab9", X + 7, Y, 2, TILE); } // 줄무늬 벽지
    else if (ch === "#") r("#b9ab96", X, Y, TILE, TILE);
    else r((x + y) % 2 ? "#efe6d6" : "#e9dfcc", X, Y, TILE, TILE);
  }));
  r("#c2b39d", 16, 29, 288, 3); // 걸레받이

  r("#d6c19f", 96, 72, 128, 48); // 탁자 밑 깔개
  r("#e6d6bb", 99, 75, 122, 42);
  r("#a9845b", 112, 84, 96, 26); // 탁자
  r("#c9a175", 112, 80, 96, 26);
  r("#8a6845", 115, 106, 3, 5);
  r("#8a6845", 202, 106, 3, 5);
  r("#fbfaf6", 122, 86, 12, 9); // 종이
  r("#cfc8bb", 124, 88, 8, 1);
  r("#cfc8bb", 124, 91, 6, 1);
  r("#5a5f6b", 150, 85, 20, 12); // 노트북
  r("#9fc3e0", 152, 87, 16, 8);
  r("#C0392B", 186, 89, 5, 6); // 컵
  r("#fbfaf6", 196, 92, 8, 10);

  const board = (col, draw) => {
    const X = col * TILE + 2;
    r("#7d6a55", X, 3, 28, 25);
    r("#fbfaf6", X + 2, 5, 24, 20);
    r("#C0392B", X + 13, 2, 2, 2); // 압정
    draw(X + 2);
  };
  board(3, (X) => { // 하루 변동과 예보 범위
    r("#dedad3", X + 1, 12, 22, 9);
    [17, 15, 18, 14, 16, 12, 17, 15, 7, 16, 15].forEach((y, i) => r(y < 10 ? "#C0392B" : "#2471A3", X + 1 + i * 2, y, 2, y < 10 ? 2 : 1));
  });
  board(9, (X) => { // 수준 변화와 경보선
    r("#f2d4d0", X + 3, 6, 5, 18);
    for (let i = 0; i < 6; i++) { r("#8C8C8C", X + 1 + i * 4, 9, 2, 1); r("#8C8C8C", X + 1 + i * 4, 21, 2, 1); }
    [15, 14, 13, 13, 14, 15, 16, 16, 15, 15, 14].forEach((y, i) => r("#2471A3", X + 1 + i * 2, y, 2, 1));
  });
  board(15, (X) => { // 사건 달력
    r("#C0392B", X, 5, 24, 4);
    for (let row = 0; row < 3; row++) for (let col = 0; col < 5; col++)
      r(row === 1 && col === 2 ? "#7D3C98" : "#d6d0c6", X + 2 + col * 4, 11 + row * 4, 3, 3);
  });

  r("#4a4e59", 18, 34, 12, 28); // 자료 서버
  r("#3a3d46", 18, 34, 12, 2);
  for (let k = 1; k < 4; k++) r("#3a3d46", 19, 34 + k * 7, 10, 1);

  MAP.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch !== "P") return;
    const [X, Y] = [x * TILE, y * TILE];
    r("#6d9f4c", X + 3, Y + 3, 10, 6);
    r("#5c8b3e", X + 6, Y + 1, 4, 4);
    r("#82b35d", X + 5, Y + 4, 2, 2);
    r("#b5693f", X + 4, Y + 9, 8, 6);
    r("#9c5733", X + 4, Y + 9, 8, 1);
  }));
  return c;
}

// 걷는 중이면 두 칸 사이
function pos(n) {
  const f = n.t > 0 ? n.t / STEP_MS : 0;
  const to = n.path[0] ?? n;
  return { px: Math.round((n.x + (to.x - n.x) * f) * TILE), py: Math.round((n.y + (to.y - n.y) * f) * TILE) };
}

// setActive(false)면 그리기를 멈춥니다 (탭이 안 보일 때).
export function mountRoom(box, controls, d, onDate) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const msgs = d.talk?.messages ?? [];
  const agentOf = Object.fromEntries(d.agents.map((a) => [a.id, a]));
  const eventOf = Object.fromEntries(d.events.map((ev) => [ev.id, ev]));

  const canvas = el("canvas", { width: W, height: H });
  canvas.setAttribute("aria-hidden", "true"); // 같은 내용은 아래 "전체 발언"에 글로 있음
  const ctx = canvas.getContext("2d");
  const bg = paintRoom();
  const tags = Object.fromEntries(d.agents.map((a) => [a.id, el("span", { className: "tag" }, a.name)]));
  const say = el("button", { type: "button", className: "say" });
  const meta = el("p", { className: "meta", hidden: true });
  const bubble = el("div", { className: "bubble", hidden: true }, say, meta);
  box.replaceChildren(canvas, ...Object.values(tags), bubble);

  let world = makeWorld(d.agents.map((a) => a.id));
  let pb = { i: -1, phase: "idle", playing: false };
  let elapsed = 0;
  let big = false;
  let wasPlaying = false;
  let shown = "";
  let raf = 0;
  let last = 0;
  let started = false;

  const speaker = () => (["walk", "type", "hold"].includes(pb.phase) ? msgs[pb.i].speaker : null);

  function sync() {
    controls.play.textContent = pb.playing ? "멈춤" : pb.phase === "done" ? "처음부터" : "재생";
    controls.play.disabled = !msgs.length;
    controls.next.disabled = pb.phase === "idle" || pb.phase === "done";
    controls.progress.textContent = msgs.length ? `${Math.max(0, Math.min(pb.i + 1, msgs.length))} / ${msgs.length}` : "";
  }

  function dispatch(event) {
    const before = pb;
    const next = advance(pb, event, msgs.length);
    if (next === pb) return;
    pb = next;
    if (event === "skip" && before.phase === "walk") world = teleport(world, msgs[before.i].speaker);
    if (pb.i !== before.i || pb.phase !== before.phase) {
      elapsed = 0;
      if (pb.phase === "walk") {
        const m = msgs[pb.i];
        world = sendTo(world, m.speaker, ANCHORS[m.about]);
        if (reduced) world = teleport(world, m.speaker);
      }
      if (pb.phase === "done") world = release(world);
    }
    if (event === "skip" || pb.phase === "done") setBig(false);
    sync();
  }

  // 말풍선을 누르면 커지고, 읽는 동안 토의가 멈춥니다. 다시 누르면 작아지고 이어서 재생합니다.
  function setBig(on) {
    if (on === big) return;
    big = on;
    bubble.classList.toggle("big", on);
    say.setAttribute("aria-expanded", String(on));
    meta.hidden = !on || !meta.childNodes.length;
    shown = "";
    if (on) { wasPlaying = pb.playing; pb = advance(pb, "pause", msgs.length); }
    else if (wasPlaying) pb = advance(pb, "play", msgs.length);
    sync();
  }

  function metaFor(m) {
    const refs = m.event_ids.map((id) => `${eventOf[id].date} ${eventOf[id].event}`).join(" / ");
    return [
      ...(m.date ? [dateLink(m.date, onDate)] : []),
      ...(refs ? [`${m.date ? " · " : ""}사건 달력: ${refs}`] : []),
    ];
  }

  function fillBubble(m) {
    const text = pb.phase === "walk" ? "" : pb.phase === "type" && !big ? m.text.slice(0, Math.floor(elapsed * CHARS_PER_MS)) : m.text;
    const now = `${pb.i}|${pb.phase === "walk"}|${text.length}|${big}`;
    if (now === shown) return;
    shown = now;
    say.style.setProperty("--who", COLORS[m.speaker] ?? COLORS.skeptic);
    say.disabled = pb.phase === "walk";
    say.replaceChildren(el("span", { className: "name" }, agentOf[m.speaker].name), el("span", { className: "text" }, text || "…"));
    meta.replaceChildren(...metaFor(m));
    meta.hidden = !big || !meta.childNodes.length;
  }

  function place() {
    const k = box.clientWidth / W;
    const sp = speaker();
    for (const n of world.npcs) {
      const { px, py } = pos(n);
      Object.assign(tags[n.id].style, { left: `${(px + 8) * k}px`, top: `${(py + 16) * k}px` });
      tags[n.id].hidden = n.id === sp; // 말풍선에 이름이 있음
    }
    bubble.hidden = !sp;
    if (!sp) return;
    fillBubble(msgs[pb.i]);

    // 위쪽 줄에 선 사람은 말풍선을 아래로, 나머지는 위로. 좌우는 방 밖으로 나가지 않게 당깁니다.
    const { px, py } = pos(world.npcs.find((n) => n.id === sp));
    const below = py < 5 * TILE;
    const ax = (px + 8) * k;
    const bw = bubble.offsetWidth;
    const left = Math.max(8, Math.min(box.clientWidth - bw - 8, ax - bw / 2));
    bubble.classList.toggle("below", below);
    bubble.style.left = `${left}px`;
    bubble.style.setProperty("--tail", `${Math.max(10, Math.min(bw - 22, ax - left - 6))}px`);
    bubble.style.top = below ? `${(py + 16) * k + 10}px` : "";
    bubble.style.bottom = below ? "" : `${box.clientHeight - py * k + 8}px`;
  }

  function draw(now) {
    ctx.drawImage(bg, 0, 0);
    for (let i = 0; i < 8; i++) { // 서버 불빛
      ctx.fillStyle = (i + Math.floor(now / 400)) % 3 ? "#6fd36f" : "#2e6b2e";
      ctx.fillRect(21 + (i % 2) * 4, 37 + Math.floor(i / 2) * 7, 2, 1);
    }
    const sp = speaker();
    const order = world.npcs.map((n) => ({ n, ...pos(n) })).sort((a, b) => a.py - b.py);
    for (const { n, px, py } of order) {
      const moving = n.t > 0;
      const bob = n.id === sp && pb.phase === "type" && Math.floor(now / 150) % 2 ? 1 : 0; // 말하는 동안 들썩임
      ctx.fillStyle = "rgba(0, 0, 0, 0.15)";
      ctx.fillRect(px + 3, py + 14, 10, 2);
      ctx.drawImage(sprite(n.id, moving && n.path[0].y < n.y, moving && n.t > STEP_MS / 2), px, py - bob);
    }
  }

  function tick(now) {
    const dt = Math.min(100, now - (last || now)); // 탭을 오래 비웠다 와도 한 번에 순간이동하지 않게
    last = now;
    if (!reduced) world = stepWorld(world, dt, Math.random);
    if (pb.playing) elapsed += dt;
    const m = msgs[pb.i];
    if (pb.phase === "walk" && arrived(world, m.speaker)) dispatch("arrived");
    else if (pb.phase === "type" && (reduced || elapsed * CHARS_PER_MS >= m.text.length)) dispatch("typed");
    else if (pb.phase === "hold" && elapsed >= holdMs(m.text)) dispatch("held");
    draw(now);
    place();
    raf = requestAnimationFrame(tick);
  }

  controls.play.onclick = () => { setBig(false); dispatch(pb.playing ? "pause" : "play"); };
  controls.next.onclick = () => dispatch("skip");
  say.onclick = () => setBig(!big);
  canvas.onclick = () => setBig(false);
  box.onkeydown = (ev) => { if (ev.key === "Escape") setBig(false); };

  // 정수 배율로만 키워 픽셀이 고르게 보이게 합니다. 320px보다 좁으면 폭에 맞춥니다.
  new ResizeObserver(() => {
    const scale = Math.min(MAX_SCALE, Math.floor(box.parentElement.clientWidth / W));
    box.style.width = scale >= 1 ? `${W * scale}px` : "100%";
  }).observe(box.parentElement);
  sync();

  return {
    setActive(on) {
      if (on && !raf) {
        last = 0;
        raf = requestAnimationFrame(tick);
        if (!started && !reduced && msgs.length) { started = true; dispatch("play"); } // 처음 열 때 한 번만 자동 재생
      }
      if (!on && raf) { cancelAnimationFrame(raf); raf = 0; }
    },
  };
}
