# 백엔드·DB 플랜 (2026-11-16)

**목표**: 매일 아침 자료를 받아 DB에 쌓고, 이상한 날과 구조 변화를 탐지하고, 에이전트 5명의 토의를 만들어 `web/feed/dashboard.json`으로 내보냅니다.

**구조**: 서버는 없습니다. GitHub Actions가 평일 아침 파이썬 스크립트 하나를 돌리고, 결과(SQLite 파일과 JSON)를 저장소에 커밋한 뒤 같은 실행 안에서 Pages에 배포합니다.

**도구**: 파이썬(이미 쓰는 pandas·statsmodels·scikit-learn), 표준 라이브러리 `sqlite3`, 새로 추가하는 것은 `anthropic` 하나입니다.

**사양**: `analysis_spec.md`의 "대시보드 (2026-11-16 추가)" 문단 (초안 작성됨, 커밋 대기). 화면 쪽은 `plan_frontend.md`이고, 두 플랜은 그 문서의 `dashboard.json` 약속으로 맞물립니다.

## 지켜야 할 것

- 사양 문단을 커밋하기 전에는 탐지를 실제 자료로 돌리지 않습니다. 그 전까지는 합성 자료 자체 점검(`python live.py`)만 돌립니다.
- 논문 숫자는 2026-10-30에서 고정입니다. `fx.END`, `data/processed/panel.csv`, `outputs/`의 표·그림은 아침 작업이 건드리지 않습니다.
- 키(`ECOS_API_KEY`, `ANTHROPIC_API_KEY`)는 로컬에서는 `.env`, Actions에서는 저장소 Secrets에만 둡니다.
- 저장소 양식을 따릅니다: `# %%` 셀 스크립트, 상수는 모듈 위쪽, 자료가 만들어지는 자리에 `assert`, 합성 자료 자체 점검 하나. 설정 파일과 로그 파일은 만들지 않습니다.
- 에이전트는 주어진 숫자와 달력에 있는 사건만 말합니다. 코드가 확인하고, 어기면 그 발언을 버립니다.

## 확인한 제약 (2026-11-16, FRED에서 직접 확인)

| 자료 | 오늘 기준 최신 | 뜻 |
|---|---|---|
| VIX, 미 10년물 | 11월 12일 | 하루쯤 늦음. 아침 작업에 필요한 날짜는 이미 올라와 있음 |
| 광의 달러지수, 엔, 대만달러 | 11월 6일 | 주 1회(월요일) 갱신. 최근 5~9일은 비어 있음 |

그래서 두 가지를 정합니다.

- **이상한 날 탐지는 매일 올라오는 자료만 씁니다** (ln VIX와 원화 자신의 최근 변동). 논문의 예보 모델(달러·엔 변화 포함)을 그대로 쓰면 최근 며칠은 계산할 수 없습니다.
- **구조 변화 탐지는 원래 3개월 늦습니다.** 앞뒤 60거래일이 필요해서, 오늘 판정할 수 있는 가장 최근 날짜는 60거래일 전입니다. 매일 아침 하루씩 새로 판정됩니다. 주 1회 갱신은 여기에 영향을 주지 않습니다.

## 파일

```
fx24.py            (고침) 받기·패널 만들기 함수를 01에서 옮겨 옴
01_data.py         (고침) 옮긴 함수를 불러 씀. 결과는 그대로여야 함
live.py            탐지·사건·점검·내보내기 함수 + 합성 자료 자체 점검
agents.py          에이전트 5명의 역할 글과 토의 생성
04_live.py         아침 작업 셀 스크립트 (받기 → DB → 탐지 → 토의 → 내보내기)
events.csv         사건 달력 (직접 작성)
db/fx24.sqlite     DB 파일 (아침 작업이 커밋)
web/feed/…         내보낸 JSON
.github/workflows/pages.yml  (고침) 예약 실행을 붙임
requirements.txt   (고침) anthropic 추가
```

## DB (SQLite 파일 하나, 표 5개)

```sql
CREATE TABLE obs (            -- 받은 원자료 그대로. 다시 받으면 덮어씀
  series TEXT, date TEXT, value REAL, PRIMARY KEY (series, date));
CREATE TABLE daily (          -- 탐지 결과. 매일 통째로 다시 계산해 덮어씀
  date TEXT PRIMARY KEY, close REAL, absr REAL, lo REAL, hi REAL, out INTEGER, tau REAL);
CREATE TABLE events (         -- events.csv를 그대로 비춤. 원본은 CSV
  id TEXT PRIMARY KEY, date TEXT, event TEXT, source TEXT);
CREATE TABLE talks (          -- 토의. 다시 만들 수 없는 유일한 자료라 덧붙이기만 함
  date TEXT, seq INTEGER, speaker TEXT, about TEXT, ref_date TEXT,
  text TEXT, event_ids TEXT, PRIMARY KEY (date, seq));
CREATE TABLE runs (           -- 실행 기록 한 줄씩
  run_date TEXT PRIMARY KEY, asof TEXT, generated_at TEXT, status TEXT, error TEXT);
```

- `obs.series`는 `01_data.py`의 이름 그대로입니다 (`close_1530`, `open`, `high`, `low`, `close_end`, `kr10y`, `vix`, `dollar`, `us10y`, `jpy`, `twd`).
- 표준 SQL만 써서, 나중에 Postgres로 옮길 때 연결 주소만 바꾸면 됩니다.
- 한계: DB 파일이 매일 커밋되어 저장소가 한 해에 수십 MB 늘어납니다 (어림). 12월 발표까지는 문제없고, 그 뒤에도 계속 돌리려면 구조 2번(관리형 DB)으로 옮깁니다.

---

## 과정 1. 사양 문단 쓰기

`analysis_spec.md`에 "대시보드 (2026-11-16 추가)" 문단을 넣고 커밋합니다. 초안은 들어가 있고, 용어는 그 문단을 따릅니다 (범위를 넘은 날, 경보선을 넘은 구간). 아래 값을 그대로 적습니다.

| 항목 | 값 |
|---|---|
| 범위 모델 입력 | ln VIX, 원화 \|r\|의 직전일·5일·22일 평균. 모델은 `03_ai.py`의 릿지와 같음 |
| 범위 모델 학습 | 2024-07-01부터, 그날 이전 자료만. 처음 120거래일 뒤부터 예측, 20거래일마다 다시 학습 |
| 범위 | 예측값 + 지난 표본 밖 잔차의 5%·95% 분위 (잔차가 60개 모인 뒤부터) |
| 이상한 날 | \|r\|이 범위 위쪽을 넘은 날 (설계상 약 5%) |
| 보고할 비교 | 범위 밖 비율: 전환 전 vs 후, 각각의 날짜 수와 함께 |
| 구조 변화 훑기 | 분석 1의 회귀(`fx.its`, ±60거래일)를 가능한 모든 날짜에 적용한 τ |
| 경보선 | 창이 시행일과 겹치지 않는 날짜(t ≤ −60)들의 \|τ\| 95% 분위. 한 번 정해지면 바뀌지 않음 |
| 사건 붙이기 | 표시된 날의 앞뒤 1거래일, 표시된 구간 안 |
| 제외 | 공휴일을 낀 수익률은 학습·판정에서 뺌 (분석 1과 같음) |

무엇이 나오든 그대로 보여 준다는 문장과, 범위 모델이 논문 AI-2와 입력이 다른 이유(위 "확인한 제약")도 적습니다.

끝난 기준: 문단이 커밋되어 있습니다. 커밋은 직접 해 주세요.

### 사양 검토에서 나온 구현 조건 (2026-11-17)

사양 문단에 적은 것 가운데 아래 과정의 설명과 달라진 곳입니다. 구현할 때 사양이 우선합니다.

- 아직 발표되지 않은 미국 자료를 앞 값으로 채우면 안 됩니다. 지금 패널의 `us.ffill(limit=3)`은 주 1회 올라오는 달러지수의 빈 날을 채워 `d_dollar_abs = 0`을 만들고, 4일째부터는 NaN이라 회귀가 그 행을 말없이 뺍니다. 아침 작업에서는 시계열마다 마지막 발표일 뒤를 비워 두고, 창의 마지막 날까지 달러지수가 있는 날짜만 τ를 냅니다. 범위도 VIX가 올라온 날만 냅니다.
- 가장 최근에 τ가 비는 날은 60이 아니라 59거래일이고, 달러지수 때문에 주 1회 며칠치가 한꺼번에 채워집니다.
- 경보선은 처음 계산한 값을 `live.py`의 상수로 적어 고정합니다. 매일 다시 계산한 값과 비교하는 `assert`를 둡니다.
- 사건 달력은 탐지를 처음 실제 자료로 돌리기 전에 채워 커밋합니다 (과정 10의 5번이 3번 앞으로 옵니다). 넣는 기준은 사양에 적습니다.
- 토의는 기준일마다 한 번만 만들고 다시 만들지 않습니다.

## 과정 2. 받기·패널 만들기 함수 옮기기

- `01_data.py`의 받기와 "2. 패널" 블록을 `fx24.py`의 함수로 옮깁니다.
  - `ecos_series(name, stat, item, start, end, key) → Series`, `fred_series(name, sid, start, end) → Series`: 받아서 읽기만 합니다 (저장 없음).
  - `build_panel(kr, us, holidays) → DataFrame`: 지금 블록과 같은 계산.
- `01_data.py`는 지금처럼 `data/raw`에 저장한 것을 읽고, 같은 함수로 패널을 만듭니다. 검증 블록은 01에 그대로 둡니다.
- 아침 작업용 공휴일: 전환 후 "환율 종가는 있는데 국고채 금리가 없는 날" 규칙을 그대로 씁니다 (지금 `POST_HOLIDAYS`를 점검하는 식과 같음). 단, 국고채가 올라온 마지막 날짜까지만 적용합니다.
- 끝난 기준:
  - 옮기기 전후 `data/processed/panel.csv`가 한 글자도 다르지 않습니다 (옮기기 전 파일을 복사해 두고 비교).
  - `python fx24.py`가 통과합니다.

## 과정 3. DB

- `live.py`
  - `connect(path) → Connection`: 표가 없으면 위 SQL로 만듭니다.
  - `upsert_obs(con, series: dict[str, Series]) → int`: `INSERT OR REPLACE`, 바뀐 행 수를 돌려줍니다.
  - `read_obs(con) → (kr, us)`: `build_panel`에 넣을 모양으로 읽습니다.
- 매일 전체 기간(2022-12-01~오늘)을 다시 받습니다. 양이 작아서(11개 시계열 × 약 1,000행) 덧붙이기 논리를 따로 만들지 않고, 정정된 값도 저절로 반영됩니다.
- 받기에 실패하면 DB를 건드리지 않고 멈춥니다.
- 자체 점검: 임시 DB에 같은 자료를 두 번 넣어도 행 수가 같고, 읽어 온 값이 넣은 값과 같습니다.

## 과정 4. 탐지 ①: 이상한 날

- `ranges(p) → DataFrame[date, pred, lo, hi, out]`
  - 상수: `MIN_TRAIN = 120`, `REFIT = 20`, `MIN_RESID = 60`, `Q = (0.05, 0.95)`.
  - `lo = max(0, pred + q05)`, `hi = pred + q95`, `out = absr > hi`.
  - 범위가 아직 없는 앞부분과 공휴일을 낀 날은 `lo`·`hi`가 비고 `out`은 거짓입니다.
- `outlier_shares(p, r) → {share_pre, share_post, n_pre, n_post}`: 범위가 있는 날만 셉니다.
- 자체 점검 (합성 자료 600일):
  - 범위 밖 비율이 0.02~0.09 사이입니다 (설계값 0.05).
  - 평소의 5배로 심은 날이 범위 밖으로 잡힙니다.
  - **미래를 보지 않습니다**: `ranges(p.iloc[:400])`이 `ranges(p).iloc[:400]`과 같습니다.

## 과정 5. 탐지 ②: 구조 변화

- `scan(p) → Series`: 창 전체가 2024-07-01 이후 자료 안에 들어가는 모든 t0에 대해 `fx.its(fx.window(p, t0)).params["post"]`. 통제변수가 비어 있는 최근 날짜는 창이 채워질 때까지 빠집니다.
- `threshold(tau) → float`: t0 ≤ −60인 τ의 절댓값 95% 분위.
- `spans(tau, thr, dates) → [{start, end, peak, tau}]`: 경보선을 넘은 날짜가 이어지면 한 구간으로 묶고, `peak`는 |τ|가 가장 큰 날입니다.
- 시행일의 τ는 논문 T5와 같아야 합니다: `assert abs(tau[0] − 0.025) < 0.001` (실제 자료를 처음 돌릴 때 확인).
- 자체 점검 (합성 자료):
  - 수준이 0.3 뛰도록 심은 날짜가 어느 구간 안에 들어갑니다 (±5거래일).
  - 이어진 날짜 3개가 구간 1개로 묶입니다.

## 과정 6. 사건 달력

- `events.csv` 양식 (제가 빈 양식과 예시 한 줄만 만들고, 내용은 직접 채웁니다):

```
date,event,source
2024-12-03,비상계엄 선포,https://...
```

- `load_events(path) → DataFrame[id, date, event, source]`
  - `id`는 `e` + 날짜 숫자 + 같은 날 안의 순서 글자입니다 (`e20241203a`). 줄을 끼워 넣어도 다른 날의 `id`가 바뀌지 않습니다.
  - 날짜가 읽히지 않거나, 사건 이름이 비었거나 80자를 넘거나, 출처가 `https://`로 시작하지 않으면 줄 번호와 함께 멈춥니다.
- `near_events(events, flagged_dates, span_list, p) → {date: [id]}`: 앞뒤 1거래일, 구간 안.
- 자체 점검: 금요일에 표시된 날에 다음 월요일 사건이 붙습니다 (달력 날짜가 아니라 거래일로 셈).

## 과정 7. 에이전트 토의

호출 순서는 코드가 정합니다. 에이전트마다 따로 부르고, 각자 자기 몫의 숫자와 그때까지의 대화만 봅니다.

| 순서 | 에이전트 | 받는 것 | 말할 것 (`about`) |
|---|---|---|---|
| 1 | `collector` 모아 | 기준일, 종가, 전일 대비, \|r\|, 아직 안 올라온 자료 | `data` |
| 2 | `detector` 살피 | 최근일의 범위와 판정, 범위 밖 비율 전·후, 구간 목록, 7월 6일 τ와 경보선 | `day`, `break` |
| 3 | `historian` 대조 | 표시된 날짜와 그 근처 사건 (`id`, 날짜, 이름) | `event` |
| 4 | `skeptic` 의심 | 오경보율 5%, 날짜 수, 논문의 최소검출효과 77%·가짜 시행일 기각률 21% | 앞 발언 중 하나에 반박 |
| 5 | `detector` 살피 | 위와 같음 | 반박에 답 |
| 6 | `chair` 정리 | 대화만 | `overall` |

- `agents.py`
  - `ROLES: dict[id, str]`: 역할 글. 공통 규칙은 한 곳에 둡니다 (1~2개 발언, 발언당 120자 이내, 주어진 숫자를 그대로 쓰고 새로 계산하지 않음, 달력에 없는 원인을 말하지 않음, 환율 방향 예측·투자 조언 금지).
  - `facts(agent_id, state) → str`: 그 에이전트 몫의 숫자를 문장으로 미리 적어 줍니다 (배율·비율도 코드가 계산해서 넣음).
  - `speak(client, agent_id, facts, transcript) → list[dict]`: `client.messages.parse(model="claude-opus-5-5", …, output_format=Turn)`로 구조화된 답을 받습니다. `Turn`은 `messages: list[{about, date, text, event_ids}]`인 pydantic 모델입니다.
  - `run_talk(client, state) → list[dict] | None`: 위 순서대로 부르고 `speaker`는 코드가 붙입니다.
- 발언마다 코드가 확인합니다 (`live.py`).
  - `message_errors(msg, dates, event_ids) → list[str]`: `about` 값, `day`이면 날짜가 자료에 있는지, 사건 `id`가 달력에 있는지, 1~160자.
  - `numbers_ok(text, allowed) → bool`: 발언에 나온 숫자가 모두 그 에이전트가 받은 글(자기 몫 + 대화)에 있는 숫자여야 합니다.
  - 어기면 오류 문장을 붙여 한 번 다시 묻고, 또 어기면 그 발언을 버립니다.
- 실패 처리: API 오류나 거절(`stop_reason == "refusal"`)이면 그 에이전트를 건너뜁니다. 발언이 하나도 안 남으면 토의는 없음(`None`)으로 두고 나머지는 그대로 내보냅니다.
- 토의는 기준일이 새로 바뀐 날에만 만듭니다. 같은 날 다시 돌리면 DB에 있는 토의를 씁니다.
- 비용: 하루 6번, 호출마다 입력·출력 각 1~2천 토큰이라 하루 200원 안팎입니다 (어림).
- 자체 점검 (API를 부르지 않음):
  - `numbers_ok("범위의 2.3배였습니다", "… 2.3배 …")`는 참, `numbers_ok("3.1배", 같은 글)`은 거짓.
  - 가짜 `speak`(정해진 답을 돌려주는 함수)를 넣어 `run_talk`을 돌리면: 달력에 없는 사건을 말한 발언은 빠지고, 전부 실패하면 `None`이 나옵니다.
- 구현할 때 SDK 사용법(구조화 출력, 거절 시 대체 모델 옵션)은 claude-api 문서로 확인합니다.

## 과정 8. 내보내기

- `export(state, feed_dir) → None`이 세 가지를 씁니다.
  - `dashboard.json`: `plan_frontend.md`의 약속 그대로. `series`는 2024-07-01부터, `paper`는 `outputs/tables`의 T5·T10에서 읽습니다.
  - `talks/날짜.json`: 그날 토의 (있을 때만).
  - `forecast_model.json`: 논문 모델의 계수는 그대로 두고 `asof`·`har`·`close_1530`·`vix_default`만 최신으로 바꾼 뒤, `selftest`의 `expected`를 다시 계산합니다.
- 내보낼 때 화면 검사기가 요구하는 모양: `out`은 `true`/`false` (DB의 0/1을 바꿈), `generated_at`은 한국 시각 `+09:00` 표기, 비율(`share_*`, `false_alarm`, `gap_share` 등)은 0~1, `meta.asof`는 `series` 마지막 날짜.
- `generated_at`은 새 자료가 없는 날에도 갱신합니다. 연휴에 "갱신이 멈췄습니다" 띠가 잘못 뜨지 않게 하려는 것입니다.
- 내보낸 파일의 최종 확인은 화면과 같은 검사기로 합니다: `node --test web/test.js`에 "`dashboard.json`이 있으면 약속을 지킨다"와 "`forecast_model.json` 자체 검증" 두 줄을 넣습니다. 규칙을 파이썬에 한 벌 더 만들지 않습니다.
- 자체 점검: `outputs/forecast_model.json`의 고정된 `har`로 `predict_json`을 돌리면 거기 적힌 `expected` 3개가 1e-9 안에서 나옵니다 (03의 식을 옮겨 적은 것이 맞는지 확인).

## 과정 9. 아침 작업과 예약 실행

- `04_live.py` 셀 순서: 받기 → `upsert_obs` → `build_panel` → `ranges`·`scan` → 사건 → 토의 → `export` → `runs`에 한 줄.
- 최근일에 `absr`·`ln_vix`·`har_22`가 없으면 "자료 미도착"으로 기록하고, 탐지는 그 전날까지로 냅니다.
- `.github/workflows/pages.yml`에 붙입니다.
  - 예약: `cron: "10 23 * * 1-5"` (UTC). 한국 시각 화~토 08:10이고, 월~금 종가를 다룹니다. 손으로도 실행할 수 있습니다.
  - 순서: 설치 → `python 04_live.py` → `node --test web/test.js` → `db/`와 `web/feed/` 커밋 → Pages 배포.
  - 점검이 실패하면 커밋도 배포도 하지 않습니다. 화면에는 어제 것이 남고, GitHub이 실패 메일을 보냅니다.
  - 권한: `contents: write`, `pages: write`, `id-token: write`. 같은 작업이 겹치지 않게 `concurrency`를 겁니다.
- 예약 실행은 기본 브랜치에서만 돕니다. `fx24`를 `main`에 합친 뒤에 켜집니다.

| 실패 | 동작 |
|---|---|
| ECOS·FRED 받기 실패 | 멈춤. DB·화면 그대로 |
| 최근일 자료 미도착 | 전날까지로 내보냄. 토의는 직전 것 유지 |
| LLM 실패·거절 | 토의 없음으로 내보냄. 차트는 갱신 |
| 내보낸 JSON이 약속을 어김 | 멈춤. 커밋·배포 안 함 |

## 과정 10. 처음 실제로 돌리는 순서

1. 사양 문단이 커밋됐는지 확인합니다.
2. 로컬에서 `python live.py` (합성 자료 점검)를 통과시킵니다.
3. `04_live.py`를 토의 없이 한 번 돌려 DB를 채우고, 시행일의 τ가 0.025인지, 범위 밖 비율이 5% 근처인지 봅니다.
4. 결과를 본 뒤 사양을 고치면 커밋 메시지에 이유를 적습니다 (기존 규칙).
5. `events.csv`를 채운 뒤 토의를 켜고 한 번 돌려, 발언을 직접 읽어 봅니다.
6. `main`에 합치고 Secrets 두 개를 넣은 뒤 손으로 한 번 실행합니다.

## 이번에 넣지 않는 것

- 방문자 질문에 답하는 서버 (구조 1번 밖).
- 뉴스 자동 수집: 사건 달력은 손으로 관리합니다.
- 에이전트가 도구를 직접 쓰는 방식: 숫자는 코드가 계산해서 주고, 에이전트는 해석과 토의만 합니다. 틀린 숫자가 나올 길을 막으려는 것입니다.
- 달러·엔의 매일 갱신되는 다른 출처 찾기: 범위 모델에서 뺐으므로 필요 없습니다.
