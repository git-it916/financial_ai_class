"""대시보드 자료 만들기: 전부 다시 받기 → DB → 탐지 2개 → 토의 → web/feed/dashboard.json.

직접 실행할 때만 돕니다 (예약 실행 없음). 매번 2022-12-01부터 오늘까지를 다시 받습니다.
ANTHROPIC_API_KEY가 없으면 로그인된 claude CLI로 토의하고, 둘 다 없으면 토의 없이 내보냅니다. 토의는 기준일마다 한 번만 만듭니다.
끝에 `node --test web/test.js`로 내보낸 파일이 화면의 약속을 지키는지 확인합니다.
"""
# %% 설정
import os
import shutil
import subprocess
from datetime import datetime

import anthropic
import pandas as pd
from dotenv import load_dotenv

import agents
import fx24 as fx
import live

load_dotenv(fx.ROOT / ".env")
ECOS_KEY = os.getenv("ECOS_API_KEY")
if not ECOS_KEY:
    raise SystemExit("ECOS_API_KEY가 .env에 없습니다.")
now = datetime.now(live.KST)

# %% 1. 받기 → DB
kr, us = live.fetch(now.strftime("%Y-%m-%d"), ECOS_KEY)
con = live.connect()
print(f"받음: ECOS ~{kr.index.max():%Y-%m-%d}, FRED ~{us.index.max():%Y-%m-%d}, DB {live.save_obs(con, kr, us):,}행")
kr, us = live.read_obs(con)

# %% 2. 패널과 범위를 넘은 날
p = live.live_panel(kr, us)
r = live.ranges(p)
shares = live.outlier_shares(r)
print(f"기준일 {p.index[-1]:%Y-%m-%d}. 범위를 넘은 날: 전환 전 {shares['n_pre']}일 중 {shares['share_pre']:.1%}, "
      f"전환 후 {shares['n_post']}일 중 {shares['share_post']:.1%}")

# %% 3. 날짜별 수준 변화
tau = live.scan(p)
reform_tau = tau[pd.Timestamp(fx.REFORM)]
assert abs(reform_tau - live.paper_numbers()["tau"]) < 0.001, f"시행일 τ {reform_tau:.4f}가 논문 T5와 다름"
thr = live.threshold(tau, p.t)
if live.THRESHOLD is None:
    print(f"경보선 {thr:.4f}: live.THRESHOLD에 적어 고정하세요 (사양).")
else:
    assert abs(thr - live.THRESHOLD) < 1e-4, f"다시 계산한 경보선 {thr:.4f}가 고정값 {live.THRESHOLD}와 다름 (원자료 정정?)"
    thr = live.THRESHOLD
span_list = live.spans(tau, thr, p.t)
print(f"시행일 τ {reform_tau:+.4f}, 경보선 ±{thr:.4f}, 구간 {len(span_list)}개, τ는 {tau.index.max():%Y-%m-%d}까지")

# %% 4. 사건 달력과 토의
ev = live.load_events()
rows = live.series_rows(p, r, tau)
asof = rows[-1]["date"]
talk_msgs = live.load_talk(con, asof)
if talk_msgs:
    print(f"{asof} 토의는 이미 있습니다 (다시 만들지 않음).")
elif os.getenv("ANTHROPIC_API_KEY") or shutil.which("claude"):
    # 키가 있으면 API, 없으면 터미널에 로그인된 claude CLI (모델은 같음)
    client = anthropic.Anthropic() if os.getenv("ANTHROPIC_API_KEY") else agents.ClaudeCLI(shutil.which("claude"))
    state = live.talk_state(p, r, tau, thr, span_list, shares, ev, us)
    talk_msgs = agents.run_talk(client, state, {x["date"] for x in rows}, set(ev.id))
    if talk_msgs:
        live.save_talk(con, asof, talk_msgs)
    print(f"토의 ({type(client).__name__}): 발언 {len(talk_msgs or [])}개")
else:
    print("ANTHROPIC_API_KEY도 claude CLI도 없어 토의 없이 내보냅니다.")

# %% 5. 저장·내보내기
archive = [d for (d,) in con.execute("SELECT DISTINCT date FROM talks ORDER BY date DESC")]
talk = {"date": asof, "messages": talk_msgs} if talk_msgs else None
data = live.dashboard(rows, thr, span_list, shares, ev, agents.AGENTS, talk, archive, live.paper_numbers(),
                      now.isoformat(timespec="seconds"), tau)
live.save_daily(con, rows, ev)
for d in archive:
    live.write_json(live.FEED / "talks" / f"{d}.json", {"date": d, "messages": live.load_talk(con, d)})
live.write_json(live.FEED / "dashboard.json", data)
with con:
    con.execute("INSERT OR REPLACE INTO runs VALUES (?, ?, ?, ?)",
                (now.isoformat(timespec="seconds"), asof, "ok", f"talk={'yes' if talk else 'no'}"))
con.close()
subprocess.run(["node", "--test", "web/test.js"], cwd=fx.ROOT, check=True, capture_output=True)
print(f"web/feed/dashboard.json 저장, 화면 약속 점검 통과 ({len(rows)}일, 사건 {len(ev)}개)")

# %% 6. 텔레그램 알림 (자료는 이미 저장됐으므로 실패해도 알리기만 함)
token, chat = os.getenv("TELEGRAM_BOT_TOKEN"), os.getenv("TELEGRAM_CHAT_ID")
try:
    if token and chat:
        live.send_telegram(token, chat, live.telegram_text(rows, shares, talk, agents.AGENTS))
        print("텔레그램 보냄")
    elif token:
        found = live.telegram_chats(token)
        print("TELEGRAM_CHAT_ID를 .env에 넣으세요. " + (f"봇과 대화한 id: {', '.join(found)}" if found else "먼저 봇에게 아무 말이나 보내세요."))
except RuntimeError as err:
    print(err)
