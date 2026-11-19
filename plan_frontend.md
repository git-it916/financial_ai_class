# 프론트엔드 플랜 (2026-11-16)

**목표**: 매일 아침 갱신되는 JSON 하나를 읽어, 대시보드(차트 2개)와 "연구실" 방에서 에이전트들이 돌아다니며 토의하는 장면을 보여 주는 정적 페이지를 만듭니다.

**구조**: 서버 없이 `web/` 폴더를 GitHub Pages에 그대로 올립니다. 페이지는 `web/feed/dashboard.json`만 읽고 LLM을 직접 부르지 않습니다. 토의는 아침 작업이 미리 만들어 둔 것을 재생합니다.

**도구**: HTML, CSS, 자바스크립트(ES 모듈)만 씁니다. 프레임워크·빌드·게임 엔진·차트 라이브러리는 쓰지 않습니다. 방은 `<canvas>`, 차트는 SVG, 점검은 `node --test`입니다.

**사양**: `analysis_spec.md`의 "대시보드 (2026-11-16 추가)" 문단 (초안 작성됨, 커밋 대기). 화면의 용어는 그 문단을 따릅니다: 하루 변동, 예보 범위, 범위를 넘은 날, 수준 변화(τ), 경보선을 넘은 구간.

**진행**: 과정 1~3 완료 (2026-11-17), 과정 4~6 완료 (2026-11-19). 아래에서 실제 구현과 달라진 곳은 그 자리에 적었습니다.

**바뀐 화면 구성 (2026-11-19, 사용자 요청)**: 아래 "화면 배치"와 과정 6의 대사 창 대신 이렇게 만들었습니다.

- 머리(질문·답·숫자 2개) 아래에 탭 3개: 매일 점검(차트 2개) / 살펴볼 날·사건(표 2개) / 연구실 토의. 탭은 주소 끝 `#daily`·`#flagged`·`#talk`로 고르고, 표·토의의 날짜를 누르면 매일 점검 탭으로 가서 그날을 보여 줍니다.
- 토의는 대사 창이 아니라 말하는 캐릭터 위(위쪽 줄에 서 있으면 아래)의 말풍선입니다. 작게는 3줄까지, 누르면 커져서 전문과 날짜·사건이 보이고 재생이 멈춥니다. 다시 누르거나 방을 누르거나 Esc를 누르면 작아지고 이어서 재생합니다.
- 방 아래에 "토의 종합": 정리 에이전트의 `overall` 발언, 토의에서 짚은 날짜, 인용한 사건. 전체 발언은 그 아래 접힌 목록에 있습니다 (말풍선을 못 보는 경우의 본문).
- 방 지도는 위쪽 벽을 2줄로 늘려 차트판을 키웠습니다 (`sim.js`의 `MAP`). 단추는 재생/멈춤·다음 두 개이고, ×2와 지난 토의 고르기(과정 8)는 아직 없습니다.
- 캐릭터는 앞·뒤 두 방향 × 걸음 2장이고, 옷은 화자 색, 머리 색으로 한 번 더 구별합니다. 이름은 발밑 HTML 이름표입니다.

## 지켜야 할 것

- 실제 자료로 낸 탐지 결과는 사양을 커밋한 뒤에만 만듭니다. 그 전까지 프론트는 손으로 만든 `sample.json`으로 개발합니다.
- 페이지에 숫자를 직접 적지 않습니다. 논문 숫자도 JSON의 `paper`에서 읽습니다 (원본은 `outputs/tables`).
- LLM과 사건 달력의 글은 `textContent`로만 넣습니다 (`innerHTML` 금지). 출처 링크는 `https://`로 시작할 때만 링크로 만듭니다.
- `.gitignore`의 `data/`는 모든 깊이의 `data` 폴더에 걸립니다. 그래서 프론트 자료 폴더 이름은 `web/feed/`입니다.
- 색은 논문 그림과 같게 씁니다: 빨강 `#C0392B`, 파랑 `#2471A3`, 보라 `#7D3C98`, 회색 `#8C8C8C`, 시행일 선 `#4D4D4D`.
- 캐릭터와 그림은 새로 만듭니다. 기존 게임의 캐릭터·그림·이름을 쓰지 않습니다.
- 주의 문구는 사양 그대로 씁니다: "이 예보는 과거 자료로 학습한 통계 모델의 추정치입니다. 환율의 방향은 예측하지 않으며, 투자나 환전 결정을 위한 조언이 아닙니다."
- 휴대폰 폭 320px에서 가로 스크롤이 생기지 않아야 합니다.

## 먼저 확인할 것 (제가 확인하지 못한 것)

- 저장소가 공개인지: 비공개 저장소의 Pages는 유료 요금제(학생 팩 포함)에서만 됩니다. Pages 사이트 자체는 항상 공개입니다.
- 예약 작업은 기본 브랜치에서만 돕니다. 지금 작업은 `fx24`에 있으므로 배포 전에 `main`에 합쳐야 합니다.

## 파일

```
web/
  index.html            섹션 뼈대
  style.css             색·배치·대사 창
  package.json          {"type": "module"} 한 줄 (node 점검용)
  test.js               node --test web/test.js
  feed/
    dashboard.json      아침 작업이 매일 덮어씀 (백엔드)
    sample.json         손으로 만든 예시, meta.sample = true
    forecast_model.json outputs/에서 복사 (백엔드)
    talks/YYYY-MM-DD.json  지난 토의 (백엔드)
  src/
    contract.js         validate(data) → 오류 문장 배열
    chart.js            lineChart(svg, opts), pathD(xs, ys)
    room.js             방 지도, 타일·캐릭터 그리기
    sim.js              순수 함수: bfs, stepWorld, advance
    forecast.js         predict, selftestFailures
    main.js             불러오기, 상태, 화면 연결
.github/workflows/pages.yml
```

계산(`contract`, `sim`, `forecast`, `pathD`)은 화면을 건드리지 않는 순수 함수로 두어 브라우저 없이 점검합니다. 상태는 고치지 않고 새로 만들어 돌려줍니다 (`world = stepWorld(world, dt, rand)`).

## 백엔드와의 약속: `dashboard.json` (schema 1)

```json
{
  "meta":   {"schema": 1, "sample": false, "asof": "2026-11-13",
             "generated_at": "2026-11-16T08:10:00+09:00", "reform": "2026-07-06"},
  "paper":  {"tau": 0.025, "tau_p": 0.85, "gap_share": 0.14, "clock_share": 0.29},
  "series": [{"date": "2026-11-13", "close": 1334.3, "absr": 0.41,
              "lo": 0.05, "hi": 0.92, "out": false, "tau": 0.03}],
  "breaks": {"threshold": 0.31, "false_alarm": 0.05, "reform_tau": 0.025,
             "spans": [{"start": "2024-12-02", "end": "2024-12-10", "peak": "2024-12-04", "tau": 0.42}]},
  "outliers": {"share_pre": 0.10, "share_post": 0.09, "n_pre": 480, "n_post": 80},
  "events": [{"id": "e012", "date": "2024-12-03", "event": "비상계엄 선포", "source": "https://..."}],
  "agents": [{"id": "collector", "name": "모아", "role": "수집"}],
  "talk":   {"date": "2026-11-16", "messages": [
              {"speaker": "detector", "about": "day", "date": "2026-11-13",
               "text": "...", "event_ids": ["e031"]}]},
  "archive": ["2026-11-16", "2026-11-13"]
}
```

위 숫자는 모양을 보이려는 예시입니다. `validate`가 확인하는 규칙은 다음과 같습니다.

- `meta.schema`는 1입니다. `meta.sample`은 `true`/`false`, `meta.generated_at`은 `+09:00`으로 끝나는 시각, `meta.asof`는 `series` 마지막 날짜입니다.
- `paper`·`breaks`·`outliers`의 값은 숫자이고, 비율(`tau_p`, `gap_share`, `clock_share`, `false_alarm`, `share_pre`, `share_post`)은 0~1입니다.
- `series`는 비어 있지 않고 날짜 오름차순입니다 (2024-07-01부터). `lo`·`hi`·`tau`는 `null`일 수 있습니다. `lo`와 `hi`는 둘 다 있거나 둘 다 `null`이고, 있으면 `lo ≤ hi`입니다. `out`은 `true`/`false`이고 `true`면 `hi`가 있습니다.
- `events`의 `id`는 겹치지 않습니다.
- `talk`은 `null`일 수 있습니다 (LLM 실패한 날). 있으면 메시지마다:
  - `speaker`는 `agents`에 있는 `id`입니다.
  - `about`은 `data` · `day` · `break` · `event` · `overall` 중 하나입니다.
  - `about`이 `day`이면 `date`가 `series`에 있습니다. 그 밖에는 `null`이어도 됩니다.
  - `event_ids`는 모두 `events`에 있습니다.
  - `text`는 공백만이 아닌 1~160자입니다 (대사 창 한 장에 들어가는 길이. 백엔드 프롬프트는 120자 이내로 요청).
- `feed/talks/날짜.json`은 `talk`과 같은 모양입니다.

## 에이전트 5명 (제 제안, 이름은 바꿔도 됩니다)

| id | 이름 | 맡은 일 | 옷 색 | 자리 (x, y) |
|---|---|---|---|---|
| `collector` | 모아 | 오늘 들어온 자료와 기준일 | 파랑 | 2, 4 |
| `detector` | 살피 | 범위 밖인 날, 구조 변화 | 빨강 | 4, 2 |
| `historian` | 대조 | 사건 달력 대조 | 보라 | 15, 2 |
| `skeptic` | 의심 | 오경보율, 검정력 | 회색 | 14, 8 |
| `chair` | 정리 | 마지막 요약 | 진회색 | 9, 7 |

## 방 (20 × 12칸, 한 칸 16px, 논리 크기 320 × 192)

```
###AA####BB####CC###    # 벽   . 바닥   T 탁자   P 화분
#..................#    A |r| 차트판   B 구조 변화 차트판
#..................#    C 사건 달력    S 자료 서버
#S.................#
#S.....TTTTTT....P.#    말하는 자리 (about → 칸)
#......TTTTTT......#      data    → 2, 3
#..................#      day     → 3, 1
#..................#      break   → 9, 1
#P................P#      event   → 15, 1
#..................#      overall → 9, 3
#..................#
####################
```

- 캔버스는 정수 배율로만 키웁니다 (`max(1, floor(폭 / 320))`, `image-rendering: pixelated`).
- 타일은 `fillRect`로 그리고, 캐릭터는 16 × 16 글자 격자(앞·뒤·옆 × 2장, 왼쪽은 옆을 뒤집음) 하나를 옷 색만 바꿔 5명에게 씁니다. 그림 파일은 없습니다.
- 대사는 캔버스가 아니라 방 아래쪽에 겹친 HTML 대사 창에 씁니다. 한글이 선명하고 줄바꿈을 직접 계산하지 않아도 됩니다. 말하는 캐릭터 머리 위에는 작은 말풍선 표시만 그립니다.

## 화면 배치

```
┌ 질문 · 답 · 핵심 숫자 2개 · 자료 기준일 ───────────┐
├ 연구실 ───────────────────┬ 토의 기록 ────────────┤
│  (방 캔버스)               │ [모아] 11/13 종가 …   │
│  ┌ 살피: 11월 13일은 … ┐   │ [살피] 범위 밖 …      │
│  └─────────────────────┘   │ [대조] 그날은 …       │
│  재생 · 다음 · 2배 · 날짜▾  │ …                     │
├ 매일 점검 ────────────────┴───────────────────────┤
│ 최근 거래일 한 문장 · 기간 버튼                     │
│ 차트 A: 하루 변동 + 예보 범위 + 범위를 넘은 날      │
│ 차트 B: 날짜별 수준 변화 + 경보선                   │
│ (차트마다 제목 · 고른 날짜의 값 · 범례 · 설명)      │
│ 살펴볼 날과 구간 표 · 사건 달력 표                  │
├ 직접 써보기 (슬라이더 3개 → 내일 변동 예보) ───────┤
└ 주의 문구 · 방법 · 코드 링크 ──────────────────────┘
```

휴대폰에서는 위에서 아래로 한 줄로 쌓습니다.

---

## 1단계: 뼈대 (합의한 기준선, 약 1일)

### 과정 1. 약속과 예시 자료

- 만드는 것: `contract.js`, `feed/sample.json`, `package.json`, `test.js`
- `validate(data) → string[]`: 위 규칙을 어긴 곳마다 한 문장. 빈 배열이면 통과입니다.
- `sample.json`은 손으로 만듭니다 (패널에서 뽑지 않습니다). 날짜 40개쯤, 범위 밖인 날 1개, 구조 변화 구간 1개, 사건 2개, 에이전트 5명, `about` 다섯 종류를 모두 쓰는 메시지 8개. `paper`만 `result.md`의 실제 값을 씁니다.
- 점검:

```js
test("예시 자료는 약속을 지킨다", () => assert.deepEqual(validate(sample), []));
test("토의가 없어도 통과",       () => assert.deepEqual(validate({...sample, talk: null}), []));
test("모르는 화자",   () => assert.match(validate(withMsg({speaker: "nobody"}))[0], /speaker/));
test("없는 사건",     () => assert.match(validate(withMsg({event_ids: ["e999"]}))[0], /event/));
test("161자 대사",    () => assert.match(validate(withMsg({text: "가".repeat(161)}))[0], /text/));
test("날짜가 거꾸로", () => assert.match(validate({...sample, series: sample.series.toReversed()})[0], /series/));
```

`withMsg(patch)`는 첫 메시지만 바꾼 `sample` 사본을 돌려주는 시험용 함수입니다.

### 과정 2. 페이지 뼈대와 토의 기록

- 만드는 것: `index.html`, `style.css`, `main.js`
- 불러오기: 기본은 `feed/dashboard.json`, 주소에 `?sample`이 있으면 `feed/sample.json`. `fetch(url, {cache: "no-cache"})`로 받습니다. 실패해도 예시로 몰래 바꾸지 않습니다.
- 띠 알림 네 가지:
  - `meta.sample`이면 "예시 자료입니다"
  - `generated_at`이 4일 넘게 지났으면 "갱신이 멈췄습니다 (마지막: …)"
  - 불러오기 실패 또는 `validate` 오류이면 첫 오류 문장을 보이고 나머지를 그리지 않습니다
  - 예보 자체 검증 실패 (과정 7)
- 머리 부분: `result.md`의 "랜딩페이지 첫 화면" 문장과 `paper`의 숫자 2개.
- 토의 기록: 메시지를 화자 색 이름표와 함께 전부 목록으로 보입니다 (`aria-live="polite"`). 방이 없어도 읽을 수 있는 본문입니다. `talk`이 `null`이면 "오늘 토의는 생성되지 않았습니다".
- 표 두 개: 표시된 날(범위 밖인 날, 구조 변화 구간), 사건 달력.
- 요약 타일 4개는 만들지 않았습니다 (2026-11-17). 같은 내용을 "매일 점검" 첫 문장(최근 거래일)과 각 차트 아래 설명(범위를 넘은 날의 비율 전·후 / 시행일의 수준 변화와 경보선)으로 옮겼습니다. 숫자가 그것을 보여 주는 그림 옆에 있게 하려는 것입니다.
- 띠 알림 중 안내와 멈춤은 맨 위 한 줄(스크롤해도 남음), 오류는 본문 자리에 문단으로 둡니다. 예보 자체 검증 실패는 "직접 써보기" 구획 안에 둡니다.
- 끝난 기준: `python -m http.server -d web 8000`을 띄우고 `localhost:8000/?sample`에서 띠 알림·기록·표가 보입니다. `sample.json`의 화자 하나를 틀리게 고치면 오류 띠만 뜹니다.

### 과정 3. 차트 2개와 날짜 선택

- 만드는 것: `chart.js`
- `lineChart(svg, {dates, ys, band, dots, marks, zones, vline, hlines, onPick}) → {highlight(date)}`. `viewBox`로 줄이지 않고 화면 폭을 재서 실제 픽셀 크기로 그립니다 (320px에서도 축 글자가 12px). 폭이 바뀌면 다시 그립니다. 색과 굵기는 `style.css`의 `.chart` 규칙에 있습니다.
- 차트 위에서 포인터를 움직이거나 누르면 그 날짜가 선택됩니다 (두 차트와 값 줄이 같이 움직임).
- `pathD(xs, ys) → string`: `null`에서 선을 끊습니다.
- 차트 A: `absr` 선, `lo`~`hi` 띠, `out`인 날 빨간 점, 시행일 세로선, 사건 날짜 눈금.
- 차트 B: `tau` 선, ±`threshold` 가로선, `spans` 음영, 시행일 세로선. 최근 60거래일은 `tau`가 `null`이므로 그 구간에 "아직 판정 전 (앞뒤 60거래일 필요)"이라고 적습니다.
- 기간 버튼 2개: 최근 1년 / 전체.
- 날짜 선택 한 곳으로 묶기: 차트의 점, 표의 행, 기록의 메시지 중 무엇을 눌러도 `select(date)` 하나가 불리고, 두 차트와 표가 같은 날짜를 강조합니다.
- 점검: `assert.equal(pathD([0,1,2,3],[1,null,2,3]).match(/M/g).length, 2)`. 나머지는 눈으로 확인합니다 (끊긴 선에 `NaN`이 없는지 개발자 도구에서 확인).

**여기까지가 "그림 2개 + 해설 목록" 기준선입니다. 방이 없어도 발표에 쓸 수 있습니다.**

---

## 2단계: 연구실 (약 2일)

### 과정 4. 방과 캐릭터 그리기

- 만드는 것: `room.js`
- `MAP`(위 12줄), `ANCHORS`(about → 칸), `HOMES`(id → 칸)를 상수로 둡니다.
- `isWalkable(x, y)`: 바닥(`.`)만 걸을 수 있습니다.
- `draw(ctx, world)`: 타일 → 캐릭터(y 순서대로) → 말하는 캐릭터 머리 위 표시.
- 캐릭터 그림은 시작할 때 에이전트별로 한 번 색을 입혀 보이지 않는 캔버스에 그려 둡니다.
- 끝난 기준: 다섯 명이 자기 자리에 서 있는 방이 휴대폰 폭에서도 깨지지 않고 보입니다.

### 과정 5. 돌아다니기

- 만드는 것: `sim.js`의 `bfs`, `stepWorld`
- `bfs(from, to, blocked) → [{x, y}] | null`: 출발 칸은 빼고 도착 칸은 넣은 경로. `blocked`는 `"x,y"` 문자열 집합입니다.
- `stepWorld(world, dtMs, rand) → world`. `world = {npcs: [{id, x, y, dir, path, progress, waitMs}], speaker: id | null}`.
  - 한 칸에 250ms로 걷습니다.
  - 할 일이 없으면 자기 자리에서 4칸 안의 빈 칸을 골라 걸어가고, 도착하면 1~3초 쉽니다.
  - 다음 칸에 다른 캐릭터가 있으면 300ms 기다렸다가 길을 다시 찾습니다.
  - `speaker`가 있으면 나머지는 멈춰서 그쪽을 봅니다.
- `rand`를 밖에서 넣어 점검이 매번 같은 결과를 내게 합니다.
- 점검:

```js
test("길은 바닥으로만 이어진다", () => { const p = bfs({x:2,y:3}, {x:15,y:1}, new Set());
  assert.ok(p.every(s => isWalkable(s.x, s.y))); assert.deepEqual(p.at(-1), {x:15,y:1}); });
test("탁자로는 못 간다", () => assert.equal(bfs({x:2,y:3}, {x:8,y:4}, new Set()), null));
test("막힌 칸은 돌아간다", () => assert.ok(!bfs({x:2,y:1}, {x:4,y:1}, new Set(["3,1"])).some(s => s.x===3 && s.y===1)));
test("2,000번 돌려도 겹치지 않는다", () => { /* 씨앗 고정 rand, 매 단계: 모두 바닥 위, 같은 칸 없음 */ });
```

### 과정 6. 토의 재생

- 만드는 것: `sim.js`의 `advance`, 대사 창, 버튼
- `advance(pb, event, n) → pb`. `pb = {i, phase, playing}`, 시작은 `{i: -1, phase: "idle", playing: false}`.
  - 메시지 하나의 순서: `walk`(말하는 자리로 걷기) → `type`(한 글자씩) → `hold`(읽을 시간) → 다음 메시지. 마지막 뒤에는 `done`.
  - `event`: `play` · `pause` · `arrived` · `typed` · `held` · `skip` · `jump:k`.
  - `skip`은 지금 단계를 바로 끝냅니다 (걷는 중이면 순간이동, 쓰는 중이면 전문 표시, 읽는 중이면 다음).
  - 멈춘 동안에는 `play` · `skip` · `jump`만 받습니다.
- 속도: 1초에 30자, 읽을 시간 1.2초 + 글자당 40ms, ×2 버튼.
- 말하는 자리가 차 있으면 가장 가까운 빈 칸에 섭니다.
- 메시지가 시작될 때 `date`가 있으면 `select(date)`를 불러 차트가 같이 움직이고, 기록의 해당 줄이 강조됩니다. 기록의 줄을 누르면 `jump:k`입니다.
- 캐릭터를 누르면 그 에이전트의 오늘 마지막 발언을 대사 창에 띄웁니다 (없으면 맡은 일 한 줄). 차트판·달력을 누르면 그 섹션으로 내려갑니다.
- 자동 재생: 페이지가 열리면 시작합니다. `prefers-reduced-motion`이면 자동 재생과 돌아다니기를 끄고 기록만 보입니다. 키보드: 스페이스 = 재생/멈춤, → = 다음.
- 점검:

```js
const s0 = {i: -1, phase: "idle", playing: false};
test("메시지가 없으면 바로 끝", () => assert.equal(advance(s0, "play", 0).phase, "done"));
test("한 메시지의 순서", () => { let s = advance(s0, "play", 2);
  assert.deepEqual(s, {i: 0, phase: "walk", playing: true});
  s = advance(s, "arrived", 2); assert.equal(s.phase, "type");
  s = advance(s, "typed", 2);   assert.equal(s.phase, "hold");
  s = advance(s, "held", 2);    assert.deepEqual(s, {i: 1, phase: "walk", playing: true}); });
test("마지막 뒤에는 done", () => assert.equal(advance({i: 1, phase: "hold", playing: true}, "held", 2).phase, "done"));
test("멈춘 동안 arrived는 무시", () => { const p = {i: 0, phase: "walk", playing: false};
  assert.deepEqual(advance(p, "arrived", 2), p); });
test("건너뛰기", () => assert.equal(advance({i: 0, phase: "type", playing: true}, "skip", 2).phase, "hold"));
```

---

## 3단계: 마무리 (약 1일)

### 과정 7. 직접 써보기 (사양 AI-2 그대로)

- 만드는 것: `forecast.js`, 슬라이더 섹션
- `predict(model, vix, dDollar, dJpy) → number`: ŷ = max(0, b₀ + Σ wᵢ(xᵢ − μᵢ)/sᵢ). VIX는 ln, 변화는 절댓값, HAR 값은 `model.har`.
- `selftestFailures(model) → 배열`: `selftest` 3세트 중 `expected`와 1e-6 넘게 다른 것. 비어 있지 않으면 경고 띠를 띄웁니다.
- 화면: 슬라이더 3개(기본값 `vix_default`, 0, 0) → 예보 %, 원 환산(ŷ × `close_1530` / 100), 80% 범위(`resid_q10`·`resid_q90`, 0 아래는 0), 단계 3개(`tiers`), 주의 문구.
- 점검: `assert.deepEqual(selftestFailures(model), [])` (`web/feed/forecast_model.json`으로).

### 과정 8. 지난 토의 보기

- `archive` 날짜를 `<select>`로 보이고, 고르면 `feed/talks/날짜.json`을 받아 화자·사건을 `validate`와 같은 규칙으로 확인한 뒤 재생을 처음부터 다시 합니다.
- 대사 창 위에 "YYYY-MM-DD 아침 기준 토의"를 적습니다. 차트는 최신 자료 그대로 두고 그 날짜만 강조합니다.
- 끝난 기준: 예시 토의 파일 2개를 오가도 재생·기록·강조가 맞습니다. 없는 날짜 파일이면 오류 띠가 뜨고 직전 토의가 남습니다.

### 과정 9. 배포와 마지막 점검

- 만드는 것: `.github/workflows/pages.yml`. `main`에 `web/**`이 올라오거나 손으로 실행하면 `node --test web/test.js` → `web/` 폴더 올리기 → Pages 배포. 액션 버전은 만들 때 최신 주 버전을 확인해서 적습니다.
- 아침 작업은 같은 파일에 예약 실행으로 붙입니다 (백엔드 플랜). 기본 토큰으로 한 커밋은 다른 워크플로를 깨우지 않으므로, 아침 작업은 자료를 커밋한 그 실행 안에서 배포까지 해야 합니다.
- 마지막 점검 목록:
  - 휴대폰 실물에서 `?sample` 열기: 가로 스크롤 없음, 방·대사 창·차트가 읽힘
  - 화면 움직임 줄이기 설정에서 기록만 보임
  - `dashboard.json`을 지우면 오류 띠, `generated_at`을 일주일 전으로 바꾸면 멈춤 띠
  - 예보 3세트가 파이썬 값과 일치

## 놓치기 쉬운 경우 (점검이 붙은 곳)

| 경우 | 기대하는 동작 | 어디서 확인 |
|---|---|---|
| LLM이 실패해 `talk`이 없음 | 차트는 그대로, 캐릭터는 돌아다니기만, 기록에 안내 | 과정 1·6 |
| 아침 작업이 며칠째 멈춤 | "갱신이 멈췄습니다" 띠 | 과정 2·9 |
| 자료 앞부분·최근일의 `null` | 선이 끊기고 `NaN`이 없음 | 과정 3 |
| 대사에 HTML이나 너무 긴 글 | 글자 그대로 보이고, 161자부터는 `validate`에서 걸림 | 과정 1·2 |
| 달력에 없는 사건, 모르는 화자 | 오류 띠, 토의를 그리지 않음 | 과정 1 |

## 이번에 넣지 않는 것

- 방향키로 움직이는 주인공 캐릭터: 휴대폰 조작 버튼과 충돌 처리가 따로 듭니다. 누르면 말하는 방식으로 먼저 내고, 원하면 과정 6 뒤에 붙입니다.
- 방문자가 에이전트에게 직접 질문하기: 서버와 키가 필요해 구조 1번 밖입니다.
- 픽셀 글꼴, 효과음, 방 여러 개.

## 다음 플랜

- `plan_backend.md`: 아침 수집, DB(SQLite 표 5개), 탐지 2개, 에이전트 토의 생성, 내보내기, 예약 실행.
- 내보낸 `dashboard.json`은 이 플랜의 `validate`로 확인합니다 (`web/test.js`에 "파일이 있으면 약속을 지킨다" 한 줄). 규칙은 자바스크립트 쪽 한 벌만 둡니다.
- `forecast_model.json`은 아침 작업이 `har`·종가·VIX 기본값만 매일 갱신합니다. 화면 쪽 식과 자체 검증은 그대로입니다.
