"""대시보드 백엔드: 받기, DB, 탐지 2개, 사건 달력, 발언 점검, 내보내기.

사양은 analysis_spec.md의 "대시보드 (2026-11-16 추가)" 문단, 실행은 04_live.py입니다.
`python live.py`는 합성 자료로만 점검합니다 (네트워크·API 키 없이).
"""
import json
import re
import sqlite3
import urllib.error
import urllib.parse
import urllib.request
from datetime import timedelta, timezone

import numpy as np
import pandas as pd

import fx24 as fx

DB = fx.ROOT / "db" / "fx24.sqlite"
FEED = fx.ROOT / "web" / "feed"
EVENTS = fx.ROOT / "events.csv"
KST = timezone(timedelta(hours=9))

# 범위 모델 (사양)
X_RANGE = ["ln_vix", "har_1", "har_5", "har_22"]
MIN_TRAIN, REFIT, MIN_RESID = 120, 20, 60
Q_LO, Q_HI = 0.05, 0.95
# 수준 변화 훑기 (사양). 경보선은 처음 실제 실행에서 계산한 값을 적어 고정한다. None이면 계산만 하고 알린다.
FALSE_ALARM = 0.05
THRESHOLD = 0.5098  # 2026-11-19 첫 실제 실행에서 계산 (t ≤ −60인 날짜의 |τ| 95% 분위)
NEEDED = ["absr", "ln_vix", "dollar", "spread", "d_dollar_abs", "monday"]  # 분석 1 회귀에 들어가는 열

SCHEMA = """
CREATE TABLE IF NOT EXISTS obs (series TEXT, date TEXT, value REAL, PRIMARY KEY (series, date));
CREATE TABLE IF NOT EXISTS daily (date TEXT PRIMARY KEY, close REAL, absr REAL, lo REAL, hi REAL, out INTEGER, tau REAL);
CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, date TEXT, event TEXT, source TEXT);
CREATE TABLE IF NOT EXISTS talks (date TEXT, seq INTEGER, speaker TEXT, about TEXT, ref_date TEXT,
                                  text TEXT, event_ids TEXT, PRIMARY KEY (date, seq));
CREATE TABLE IF NOT EXISTS runs (run_at TEXT PRIMARY KEY, asof TEXT, status TEXT, note TEXT);
"""


def ymd(d) -> str:
    return pd.Timestamp(d).strftime("%Y-%m-%d")


# %% 받기
def fetch(end: str, key: str) -> tuple[pd.DataFrame, pd.DataFrame]:
    """2022-12-01부터 end까지 전부 다시 받는다. 하나라도 이상하면 멈춘다 (DB는 건드리지 않음)."""
    def get(url: str, name: str, ok) -> bytes:
        body = urllib.request.urlopen(url, timeout=60).read()
        if not ok(body):  # 주소에 키가 들어 있으므로 오류에는 이름만 적는다
            raise RuntimeError(f"{name}: 예상과 다른 응답 {body[:120]!r}")
        return body

    kr = pd.concat([fx.parse_ecos(get(fx.ecos_url(stat, item, fx.START, end, key), name,
                                      lambda b: b'"StatisticSearch"' in b), name)
                    for name, (stat, item) in fx.ECOS.items()], axis=1, sort=True)
    us = pd.concat([fx.parse_fred(get(fx.fred_url(sid, fx.START, end), sid,
                                      lambda b: b.startswith(b"observation_date")), sid, name)
                    for name, sid in fx.FRED.items()], axis=1, sort=True)
    return kr, us


# %% DB
def connect(path=DB) -> sqlite3.Connection:
    path.parent.mkdir(exist_ok=True)
    con = sqlite3.connect(path)
    con.executescript(SCHEMA)
    return con


def save_obs(con, kr: pd.DataFrame, us: pd.DataFrame) -> int:
    """받은 값을 그대로 덮어쓴다. 빈 값(휴일)도 행으로 남겨야 패널이 논문과 같게 만들어진다."""
    rows = [(name, ymd(d), None if pd.isna(v) else float(v))
            for df in (kr, us) for name, s in df.items() for d, v in s.items()]
    with con:
        con.executemany("INSERT OR REPLACE INTO obs VALUES (?, ?, ?)", rows)
    return len(rows)


def read_obs(con) -> tuple[pd.DataFrame, pd.DataFrame]:
    df = pd.read_sql("SELECT series, date, value FROM obs", con, parse_dates=["date"])
    wide = lambda names: (df[df.series.isin(names)].pivot(index="date", columns="series", values="value")
                          [list(names)].rename_axis(None).rename_axis(None, axis=1))
    return wide(fx.ECOS), wide(fx.FRED)


# %% 패널
US_COLS = {"vix": ["ln_vix"], "dollar": ["dollar", "d_dollar_abs"], "us10y": ["spread", "d_us10y_abs"],
           "jpy": ["d_jpy_abs"], "twd": ["d_twd_abs"]}


def live_panel(kr: pd.DataFrame, us: pd.DataFrame) -> pd.DataFrame:
    """논문과 같은 패널을 받은 날까지 만든다. 논문 기간 밖에서만 두 가지가 다르다 (사양).
    - 2026-10-30 뒤 공휴일은 '종가는 있는데 국고채 금리가 없는 평일'. 국고채가 아직 없는 마지막 날들은 뺀다.
    - 아직 발표되지 않은 미국 자료는 앞 값으로 채우지 않는다 (미국 휴일은 논문처럼 채운다)."""
    kr = kr.loc[:kr.kr10y.last_valid_index()]
    closed = kr.index[kr.close_1530.notna() & kr.kr10y.isna() & (kr.index >= fx.REFORM)]
    missing = set(pd.to_datetime(fx.POST_HOLIDAYS)) - set(closed)
    assert not missing, f"논문의 전환 후 공휴일이 규칙과 다름: {sorted(missing)}"
    p = fx.build_panel(kr, us, closed)
    need = p.index - pd.offsets.BDay(1)  # 한국 날짜 t에 붙는 미국 날짜
    for col, cols in US_COLS.items():
        p.loc[need > us[col].last_valid_index(), cols] = np.nan
    return p


# %% 탐지 ①: 범위를 넘은 날
def ranges(p: pd.DataFrame) -> pd.DataFrame:
    """그날 이전 자료로만 학습한 릿지 예측 + 그날 이전 표본 밖 잔차의 5%·95% 분위.
    공휴일을 낀 날과 입력이 빈 날은 학습에도 예측에도 쓰지 않는다. 날 수도 그 날들을 빼고 센다."""
    use = p[(p.index >= fx.TRAIN_START) & ~p.holiday_adjacent & p[X_RANGE + ["absr"]].notna().all(axis=1)]
    pred = pd.Series(np.nan, index=use.index)
    for start in range(MIN_TRAIN, len(use), REFIT):  # 20일마다 다시 학습하고, 다음 20일을 예측
        model = fx.ridge().fit(use[X_RANGE].iloc[:start], use.absr.iloc[:start])
        block = use.index[start:start + REFIT]
        pred[block] = model.predict(use.loc[block, X_RANGE])
    resid = use.absr - pred
    past = resid.expanding(MIN_RESID)
    lo = (pred + past.quantile(Q_LO).shift(1)).clip(lower=0)
    hi = pred + past.quantile(Q_HI).shift(1)
    return pd.DataFrame({"pred": pred, "lo": lo, "hi": hi, "out": use.absr > hi})


def outlier_shares(r: pd.DataFrame) -> dict:
    """범위가 있는 날 가운데 상한을 넘은 날의 비율. 전환 후는 2026-07-06부터."""
    has = r[r.hi.notna()]
    pre, post = has[has.index < fx.REFORM], has[has.index >= fx.REFORM]
    share = lambda x: float(x.out.mean()) if len(x) else 0.0
    return {"share_pre": share(pre), "share_post": share(post), "n_pre": len(pre), "n_post": len(post)}


# %% 탐지 ②: 날짜별 수준 변화
def scan(p: pd.DataFrame) -> pd.Series:
    """날짜마다 분석 1의 회귀(앞뒤 60거래일)를 적용한 τ. 창이 2024-07-01 이후 자료로 다 차는 날짜만 낸다."""
    t_first = int(p.loc[p.index >= fx.TRAIN_START, "t"].iloc[0])
    by_t = pd.Series(p.index, index=p.t)
    tau = {}
    for t0 in range(t_first + fx.N_MAIN, int(p.t.max()) - fx.N_MAIN + 2):
        w = fx.window(p, t0)
        if w[NEEDED].isna().any().any():  # 아직 발표되지 않은 자료가 있으면 내지 않는다 (회귀가 말없이 빼지 않게)
            continue
        tau[by_t[t0]] = fx.its(w).params["post"]
    return pd.Series(tau, name="tau", dtype=float)


def threshold(tau: pd.Series, t: pd.Series) -> float:
    """창 전체가 시행일 전에 끝나는 날짜(t ≤ −60)의 |τ| 95% 분위."""
    base = tau[t.reindex(tau.index) <= -fx.N_MAIN]
    return float(base.abs().quantile(1 - FALSE_ALARM))


def spans(tau: pd.Series, thr: float, t: pd.Series) -> list[dict]:
    """경보선을 넘은 날짜가 연속한 거래일이면 한 구간으로 묶는다."""
    above = tau[tau.abs() > thr]
    if above.empty:
        return []
    group = (t.reindex(above.index).diff() != 1).cumsum().to_numpy()
    out = []
    for _, g in above.groupby(group):
        peak = g.abs().idxmax()
        out.append({"start": ymd(g.index[0]), "end": ymd(g.index[-1]), "peak": ymd(peak), "tau": round(float(g[peak]), 3)})
    return out


# %% 사건 달력
def load_events(path=EVENTS) -> pd.DataFrame:
    """events.csv(date, event, source). id는 e + 날짜 숫자 + 같은 날 안의 순서 글자 (e20241203a).
    줄을 끼워 넣어도 다른 날의 id는 바뀌지 않는다. 형식이 틀린 줄이 있으면 줄 번호와 함께 멈춘다."""
    ev = pd.read_csv(path, dtype=str, keep_default_na=False, encoding="utf-8-sig")
    if list(ev.columns) != ["date", "event", "source"]:
        raise ValueError(f"{path.name}: 열은 date,event,source여야 합니다 (지금 {list(ev.columns)})")
    for i, row in ev.iterrows():
        at = f"{path.name} {i + 2}행"
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", row.date) or pd.isna(pd.to_datetime(row.date, errors="coerce")):
            raise ValueError(f"{at}: 날짜가 아닙니다 ({row.date!r})")
        if not 1 <= len(row.event.strip()) <= 80:
            raise ValueError(f"{at}: 사건 이름은 1~80자입니다")
        if not row.source.startswith("https://"):
            raise ValueError(f"{at}: 출처는 https://로 시작해야 합니다")
    ev = ev.sort_values("date", kind="stable").reset_index(drop=True)
    letters = ev.groupby("date").cumcount().map(lambda k: "abcdefghijklmnopqrstuvwxyz"[k])
    return ev.assign(id="e" + ev.date.str.replace("-", "") + letters)[["id", "date", "event", "source"]]


def near_events(ev: pd.DataFrame, days: list[str], span_list: list[dict], trading: pd.DatetimeIndex) -> dict:
    """표시된 날의 앞뒤 1거래일(그 사이의 휴일 포함), 표시된 구간 안의 사건 id."""
    out = {}
    for d in days:
        k = trading.get_loc(pd.Timestamp(d))
        lo, hi = trading[max(0, k - 1)], trading[min(len(trading) - 1, k + 1)]
        out[d] = ev[(ev.date >= ymd(lo)) & (ev.date <= ymd(hi))].id.tolist()
    for s in span_list:
        out[f"{s['start']}~{s['end']}"] = ev[(ev.date >= s["start"]) & (ev.date <= s["end"])].id.tolist()
    return {k: v for k, v in out.items() if v}


# %% 발언 점검 (에이전트가 받은 숫자와 달력 밖의 말을 못 하게)
ABOUT = {"data", "day", "break", "event", "overall"}
NUMBER = re.compile(r"\d[\d,]*(?:\.\d+)?")


def numbers(text: str) -> set[float]:
    return {float(m.replace(",", "")) for m in NUMBER.findall(text)}


def numbers_ok(text: str, given: str) -> bool:
    """발언의 숫자가 모두 받은 글(자기 몫 + 그때까지의 토의)에 있는지."""
    return numbers(text) <= numbers(given)


def message_errors(m: dict, dates: set, event_ids: set, allowed: set = ABOUT) -> list[str]:
    """web/src/contract.js의 토의 규칙과 같다. 어기면 이유를 돌려준다."""
    e = []
    if m.get("about") not in allowed:
        e.append(f"about은 {sorted(allowed)} 중 하나여야 합니다 (받은 값 {m.get('about')!r})")
    if m.get("about") == "day" and m.get("date") not in dates:
        e.append(f"about이 day이면 date는 자료에 있는 거래일이어야 합니다 (받은 값 {m.get('date')!r})")
    bad = [i for i in m.get("event_ids", []) if i not in event_ids]
    if bad:
        e.append(f"받은 자료에 없는 사건 id: {bad}")
    text = m.get("text") or ""
    if not text.strip() or len(text) > 160:
        e.append(f"text는 1~160자여야 합니다 (지금 {len(text)}자)")
    return e


# %% 토의에 넘길 숫자
def paper_numbers() -> dict:
    """논문 숫자는 outputs/tables에서만 읽는다."""
    t8 = pd.read_csv(fx.TABLES / "T8_robustness.csv", encoding="utf-8-sig").iloc[0]
    t10 = pd.read_csv(fx.TABLES / "T10_time_of_day.csv", encoding="utf-8-sig", index_col=0)
    return {"tau": float(t8.tau), "tau_p": float(t8.tau_p), "mde_pct": float(t8.mde_pct_of_pre),
            "placebo_reject": float(t8.placebo_reject_share),
            "gap_share": float(t10.at["gap", "var_share"]), "clock_share": float(t10.at["gap", "clock_share"])}


RECENT = 20  # 토의가 보는 "최근" 거래일 수 (한 달쯤)
YEAR_DAYS = 250


def reaction_day(date: str, event: str, trading: pd.DatetimeIndex) -> pd.Timestamp | None:
    """사건이 원/달러 15:30 종가에 처음 반영되는 거래일. 미국 날짜 사건(FOMC)은 한국 다음 거래일이다."""
    d = pd.Timestamp(date) + pd.Timedelta(days=1 if "미국 날짜" in event else 0)
    k = trading.searchsorted(d)
    return trading[k] if k < len(trading) else None


def talk_state(p, r, tau, thr, span_list, shares, ev, us) -> dict:
    """에이전트에게 줄 숫자와 비교 기준을 코드가 모두 계산해 둔다. 에이전트는 계산하지 않는다.

    토의의 질문은 "최신 자료로 봐도 24시간 거래 뒤 변동이 커졌나, 최근 눈여겨볼 날이 있나"다.
    그래서 숫자마다 비교할 짝(전환 전 평균, 변화가 없어도 나오는 수, 최근 1년)을 같이 준다.
    예전에는 숫자만 넘겨서 에이전트가 읽어 주기만 했고, 오래된 경보 구간(2026-04)을 매일 다시 꺼냈다.
    """
    asof = p.index[-1]
    rr = r.reindex(p.index)
    last = rr.iloc[-1]
    a = p.absr[p.absr.notna() & ~p.holiday_adjacent]  # 논문처럼 공휴일을 낀 날은 뺀다
    recent, year = a.iloc[-RECENT:], a.iloc[-YEAR_DAYS:]
    t = p.t.reindex(a.index)
    pre = a[(t >= -fx.N_MAIN) & (t < 0)]  # 논문 주 표본의 전환 전 구간 (t = −60 ~ −1)
    top = recent.idxmax()
    close0 = float(p.close_1530[pd.Timestamp(fx.REFORM)])
    need = asof - pd.offsets.BDay(1)

    events_recent = []
    for i, d, e in ev[(ev.date >= ymd(recent.index[0])) & (ev.date <= ymd(asof))][["id", "date", "event"]].itertuples(index=False):
        day = reaction_day(d, e, p.index)
        if day is not None and day in a.index:
            events_recent.append({"id": i, "date": d, "event": e, "day": ymd(day), "absr": float(a[day]), "out": bool(rr.out.get(day) is True)})
    near_top = near_events(ev, [ymd(top)], [], p.index).get(ymd(top), [])
    used = {x["id"] for x in events_recent} | set(near_top)
    return {
        "asof": ymd(asof), "close": float(p.close_1530.iloc[-1]), "r": float(p.r.iloc[-1]), "absr": float(p.absr.iloc[-1]),
        "hi": None if pd.isna(last.hi) else float(last.hi), "out": bool(last.out is True),
        "vix_late": ymd(us.vix.last_valid_index()) if us.vix.last_valid_index() < need else None,
        "quiet_pct": round(100 * float((year <= p.absr.iloc[-1]).mean())),  # 최근 1년 중 오늘보다 작게 움직인 날
        "close_reform": close0, "chg_reform": 100 * (float(p.close_1530.iloc[-1]) / close0 - 1),
        "recent": {"n": len(recent), "start": ymd(recent.index[0]), "mean": float(recent.mean()), "pre_mean": float(pre.mean()),
                   "post_mean": float(a[a.index >= fx.REFORM].mean()), "top": ymd(top), "top_absr": float(recent[top]),
                   "mean_ex_top": float(recent.drop(top).mean()), "n_out": int(rr.out.reindex(recent.index).eq(True).sum()),
                   "expected_out": RECENT * FALSE_ALARM},
        "shares": shares, "threshold": thr, "false_alarm": FALSE_ALARM,
        "reform_tau": float(tau.get(pd.Timestamp(fx.REFORM), np.nan)),
        "spans_post": [s for s in span_list if s["end"] >= fx.REFORM], "tau_last": ymd(tau.dropna().index.max()),
        "events_recent": events_recent, "near_top": near_top,
        "events": {i: (d, e) for i, d, e in ev[ev.id.isin(used)][["id", "date", "event"]].itertuples(index=False)},
        "paper": paper_numbers(),
    }


# %% 저장·내보내기
def num(v, digits: int):
    return None if v is None or pd.isna(v) else round(float(v), digits)


def save_daily(con, rows: list[dict], ev: pd.DataFrame) -> None:
    with con:
        con.execute("DELETE FROM daily")
        con.executemany("INSERT INTO daily VALUES (?, ?, ?, ?, ?, ?, ?)",
                        [(x["date"], x["close"], x["absr"], x["lo"], x["hi"], int(x["out"]), x["tau"]) for x in rows])
        con.execute("DELETE FROM events")
        con.executemany("INSERT INTO events VALUES (?, ?, ?, ?)", ev.itertuples(index=False, name=None))


def load_talk(con, date: str) -> list[dict] | None:
    rows = con.execute("SELECT speaker, about, ref_date, text, event_ids FROM talks WHERE date = ? ORDER BY seq",
                       (date,)).fetchall()
    return [{"speaker": s, "about": a, "date": d, "text": t, "event_ids": json.loads(e)} for s, a, d, t, e in rows] or None


def save_talk(con, date: str, messages: list[dict]) -> None:
    """토의는 기준일마다 한 번만 만들고 다시 만들지 않는다 (사양). 이미 있으면 멈춘다."""
    with con:
        con.executemany("INSERT INTO talks VALUES (?, ?, ?, ?, ?, ?, ?)",
                        [(date, k, m["speaker"], m["about"], m["date"], m["text"], json.dumps(m["event_ids"]))
                         for k, m in enumerate(messages)])


def series_rows(p, r, tau) -> list[dict]:
    s = p.loc[fx.TRAIN_START:]
    rr = r.reindex(s.index)
    return [{"date": ymd(d), "close": num(s.close_1530[d], 2), "absr": num(s.absr[d], 4),
             "lo": num(rr.lo[d], 4), "hi": num(rr.hi[d], 4), "out": bool(rr.out[d] is True),
             "tau": num(tau.get(d), 4)} for d in s.index]


def dashboard(rows, thr, span_list, shares, ev, agents, talk, archive, paper, generated_at, tau) -> dict:
    """web/src/contract.js의 schema 1."""
    return {
        "meta": {"schema": 1, "sample": False, "asof": rows[-1]["date"], "generated_at": generated_at, "reform": fx.REFORM},
        "paper": {"tau": round(paper["tau"], 3), "tau_p": round(paper["tau_p"], 2),
                  "gap_share": round(paper["gap_share"], 2), "clock_share": round(paper["clock_share"], 2)},
        "series": rows,
        "breaks": {"threshold": round(thr, 4), "false_alarm": FALSE_ALARM,
                   "reform_tau": round(float(tau[pd.Timestamp(fx.REFORM)]), 4), "spans": span_list},
        "outliers": {k: (round(v, 4) if isinstance(v, float) else v) for k, v in shares.items()},
        "events": ev.to_dict("records"),
        "agents": agents,
        "talk": talk,
        "archive": archive,
    }


def write_json(path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")


# %% 텔레그램 알림 (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID가 .env에 있을 때만)
def telegram_text(rows: list[dict], shares: dict, talk: dict | None, agents: list[dict]) -> str:
    """결론 한 줄 → 오늘 숫자 → 발언 전체. 휴대폰 알림에 결론이 먼저 보이게."""
    last = rows[-1]
    band = "예보 범위 없음" if last["hi"] is None else f"예보 상한 {last['hi']:.2f}% {'넘음' if last['out'] else '안'}"
    head = [f"fx24 · {last['date']}"]
    body = [f"하루 변동 {last['absr']:.2f}% · {band}",
            f"전환 후 상한을 넘은 날 {shares['share_post']:.1%} ({shares['n_post']}일 중, 변화가 없어도 5%)"]
    if not talk:
        return "\n".join(head + body + ["(토의 없음)"])
    name = {a["id"]: a["name"] for a in agents}
    verdict = [m["text"] for m in talk["messages"] if m["about"] == "overall"]
    said = [f"{name[m['speaker']]}: {m['text']}" for m in talk["messages"] if m["about"] != "overall"]
    return "\n".join(head + verdict + [""] + body + [""] + said)


def _telegram(token: str, method: str, data: dict | None = None) -> dict:
    """봇 토큰이 주소에 들어가므로 오류에는 상태와 텔레그램의 설명만 적는다."""
    body = urllib.parse.urlencode(data).encode() if data else None
    try:
        with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/{method}", data=body, timeout=30) as res:
            return json.loads(res.read())
    except urllib.error.HTTPError as err:
        raise RuntimeError(f"텔레그램 {method} 실패: HTTP {err.code} {json.loads(err.read() or b'{}').get('description', '')}") from None
    except urllib.error.URLError as err:
        raise RuntimeError(f"텔레그램 {method} 실패: {err.reason}") from None


def send_telegram(token: str, chat_id: str, text: str) -> None:
    _telegram(token, "sendMessage", {"chat_id": chat_id, "text": text[:4000], "disable_web_page_preview": "true"})


def telegram_chats(token: str) -> list[str]:
    """봇에게 말을 건 대화의 id. TELEGRAM_CHAT_ID를 처음 정할 때 쓴다."""
    got = _telegram(token, "getUpdates").get("result", [])
    chats = {u["message"]["chat"]["id"]: u["message"]["chat"].get("username") or u["message"]["chat"].get("title", "")
             for u in got if "message" in u}
    return [f"{cid} ({who})" for cid, who in chats.items()]


# %% 합성 자료 점검
def synthetic(seed: int = 0, jump_at: str | None = None, jump: float = 0.0):
    """논문 기간과 같은 달력의 가짜 kr·us. jump_at부터 |r|에 jump를 더한다. 달러지수만 일주일 늦게 끝난다."""
    rng = np.random.default_rng(seed)
    days = pd.bdate_range(fx.START, "2026-11-13")
    n = len(days)
    vix = np.exp(3 + np.cumsum(rng.normal(0, 0.03, n)) * 0.3)
    sigma = 0.35 * np.exp(0.5 * (np.log(vix) - 3))
    e = np.abs(rng.normal(0, sigma)) + (jump * (days >= jump_at) if jump_at else 0)
    r = e * rng.choice([-1, 1], n)
    close = 1300 * np.exp(np.cumsum(r) / 100)
    kr = pd.DataFrame({"open": close, "close_1530": close, "low": close * 0.99, "high": close * 1.01,
                       "close_end": close, "kr10y": 3 + rng.normal(0, 0.05, n)}, index=days)
    kr.loc[pd.to_datetime(fx.POST_HOLIDAYS), "kr10y"] = np.nan
    us = pd.DataFrame({"vix": vix, "dollar": 120 + np.cumsum(rng.normal(0, 0.3, n)), "us10y": 4 + rng.normal(0, 0.05, n),
                       "jpy": 150 + np.cumsum(rng.normal(0, 0.5, n)), "twd": 31 + np.cumsum(rng.normal(0, 0.05, n))},
                      index=days)
    us = us.loc[:"2026-11-12"]
    us.loc["2026-11-09":, "dollar"] = np.nan  # 주 1회 갱신: 11-06이 마지막
    return kr, us


if __name__ == "__main__":
    import tempfile
    from pathlib import Path

    kr, us = synthetic()
    with tempfile.TemporaryDirectory() as tmp:  # DB: 두 번 넣어도 행 수가 같고, 읽은 값이 넣은 값과 같다
        con = connect(Path(tmp) / "t.sqlite")
        n1 = save_obs(con, kr, us)
        save_obs(con, kr, us)
        assert con.execute("SELECT COUNT(*) FROM obs").fetchone()[0] == n1
        kr2, us2 = read_obs(con)
        pd.testing.assert_frame_equal(kr2, kr, check_freq=False)
        pd.testing.assert_frame_equal(us2, us, check_freq=False)
        con.close()

    p = live_panel(kr, us)
    # 11-09(월)에는 11-06(금) 미국 값이 붙으므로 있고, 11-10부터는 발표 전이라 비어야 한다
    assert p.loc["2026-11-10":, "d_dollar_abs"].isna().all() and p.loc["2026-11-09", "d_dollar_abs"] > 0, \
        "발표 전 달러지수를 채움"
    assert not set(pd.to_datetime(fx.POST_HOLIDAYS)) & set(p.index)

    r = ranges(p)
    sh = outlier_shares(r)
    share = r.out[r.hi.notna()].mean()
    assert 0.02 <= share <= 0.09, share
    assert pd.notna(r.hi.iloc[-1]), "달러지수가 늦어도 범위는 나와야 함"
    pd.testing.assert_frame_equal(ranges(p.iloc[:500]), r.iloc[:len(ranges(p.iloc[:500]))])  # 미래를 보지 않는다
    spike = p.copy()
    d = r.index[400]
    spike.loc[d, "absr"] = 5 * r.hi[d]
    assert ranges(spike).out[d], "심은 큰 날을 못 잡음"

    kr_j, us_j = synthetic(seed=1, jump_at="2025-06-02", jump=0.3)
    pj = live_panel(kr_j, us_j)
    tau = scan(pj)
    assert tau.index.max() < pd.Timestamp("2026-11-13") - pd.offsets.BDay(fx.N_MAIN - 1), "창이 덜 찬 날짜에 τ를 냄"
    thr = threshold(tau, pj.t)
    sp = spans(tau, thr, pj.t)
    jump_t = int(pj.t[pd.Timestamp("2025-06-02")])
    hits = [s for s in sp if pj.t[pd.Timestamp(s["start"])] - 5 <= jump_t <= pj.t[pd.Timestamp(s["end"])] + 5]
    assert hits, f"심은 수준 변화를 못 잡음 (경보선 {thr:.3f}, 구간 {sp})"
    t3 = pd.Series([1, 2, 3, 7], index=pd.to_datetime(["2025-01-02", "2025-01-03", "2025-01-06", "2025-01-10"]))
    three = spans(pd.Series([0.5, 0.6, 0.4, 0.5], index=t3.index), 0.3, t3)
    assert [(s["start"], s["end"], s["peak"]) for s in three] == [("2025-01-02", "2025-01-06", "2025-01-03"),
                                                                  ("2025-01-10", "2025-01-10", "2025-01-10")]

    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "events.csv"
        path.write_text("date,event,source\n2025-01-13,월요일 사건,https://a.example\n2025-01-13,같은 날,https://b.example\n",
                        encoding="utf-8")
        ev = load_events(path)
        assert ev.id.tolist() == ["e20250113a", "e20250113b"]
        trading = pd.bdate_range("2025-01-06", "2025-01-17")
        assert near_events(ev, ["2025-01-10"], [], trading) == {"2025-01-10": ["e20250113a", "e20250113b"]}  # 금요일 → 다음 월요일
        path.write_text("date,event,source\n2025-01-13,사건,http://a.example\n", encoding="utf-8")
        try:
            load_events(path)
            raise AssertionError("http 출처를 받음")
        except ValueError as err:
            assert "2행" in str(err)
    real = load_events()
    assert real.id.is_unique and len(real) > 0

    assert numbers_ok("범위의 2.3배였습니다", "… 2.3배 …") and not numbers_ok("3.1배", "… 2.3배 …")
    assert numbers_ok("8월 5일 종가는 1,521.4원", "2026-08-05 종가 1521.4원")
    assert message_errors({"about": "day", "date": "2026-08-05", "event_ids": [], "text": "x"}, {"2026-08-05"}, set()) == []
    assert len(message_errors({"about": "gossip", "date": None, "event_ids": ["e1"], "text": ""}, set(), set())) == 3

    rows = series_rows(p, r, scan(p))
    json.dumps(rows, allow_nan=False)
    assert rows[0]["date"] >= fx.TRAIN_START and rows[-1]["date"] == ymd(p.index[-1])
    print(f"ok: 범위를 넘은 날 {share:.1%} (전 {sh['n_pre']}일, 후 {sh['n_post']}일), 경보선 {thr:.3f}, "
          f"심은 변화 → {hits[0]['start']}~{hits[0]['end']}")
