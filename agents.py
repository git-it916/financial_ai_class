"""연구실 토의: 에이전트 5명을 정해진 순서로 따로 부른다.

숫자는 live.talk_state가 미리 계산해 글로 주고, 에이전트는 받은 글 안에서만 말한다.
받지 않은 숫자나 달력에 없는 사건이 나오면 한 번 다시 묻고, 또 어기면 그 발언을 버린다 (사양).
`python agents.py`는 API를 부르지 않고 가짜 응답으로 점검한다.
"""
from typing import Literal

import anthropic
from pydantic import BaseModel

import fx24 as fx
import live

MODEL = "claude-opus-5-5"
AGENTS = [
    {"id": "collector", "name": "Fetch", "role": "수집"},
    {"id": "detector", "name": "Scan", "role": "탐지"},
    {"id": "historian", "name": "Match", "role": "사건 대조"},
    {"id": "skeptic", "name": "Doubt", "role": "반박"},
    {"id": "chair", "name": "Wrap", "role": "결론"},
]
NAME = {a["id"]: a["name"] for a in AGENTS}
ALLOWED = {"collector": {"data"}, "detector": {"day", "break"}, "historian": {"event"},
           "skeptic": {"data", "day", "break", "event"}, "chair": {"overall"}}
# 한 바퀴만 돈다. 반박에 대한 답은 Wrap이 결론에서 한다 (예전엔 Scan이 한 번 더 말해서 길기만 했음).
ORDER = ["collector", "detector", "historian", "skeptic", "chair"]
MAX_SAY = {"detector": 2}  # 나머지는 한 마디
LATE_NAME = {"vix": "VIX", "dollar": "달러지수", "us10y": "미 국채 10년", "jpy": "엔/달러", "twd": "대만달러"}

RULES = """너는 원/달러 변동성 대시보드 팀 채널에서 보고하는 에이전트다.
토의가 답할 질문은 하나다: "오늘 따로 들여다볼 날이 있나?" 모든 발언은 이 질문에 답하는 데 쓰여야 한다.

말투
- 팀 슬랙처럼 짧게 해요체로. 한 문장에 한 가지, 발언 하나에 80자 안쪽.
- 숫자부터 말한다. 날짜는 8/5, 11/19처럼 쓴다.
- 인사, 맞장구, 감탄을 하지 않는다. "~것으로 보입니다", "~라고 할 수 있습니다", "~에 대해" 같은 돌려 말하기도 하지 않는다.
  나쁜 예: "8월 5일의 하루 변동은 예보 범위의 상한을 넘은 것으로 보입니다."
  좋은 예: "8/5는 1.12% 움직여 상한 0.88%를 넘었어요."

지킬 것
- 숫자는 [받은 자료]와 [지금까지의 토의]에 있는 것만 그대로 쓴다. 새로 계산하거나 반올림을 바꾸지 않는다.
- 사건은 [받은 자료]에 id가 있는 것만 말하고, 그 id를 event_ids에 넣는다. 사건을 원인이라고 단정하지 않는다.
- 환율 방향을 예측하거나 투자·환전 조언을 하지 않는다.
- about: data(받은 자료), day(특정 거래일), break(수준 변화와 경보선), event(사건 달력), overall(결론).
  about이 day이면 date에 그 거래일(YYYY-MM-DD)을, 아니면 null을 넣는다.
"""
ROLES = {
    "collector": f"너는 {NAME['collector']}(수집). 기준일 종가, 하루 변동, 아직 안 들어온 자료를 한 마디로. about은 data.",
    "detector": f"너는 {NAME['detector']}(탐지). 첫 마디: 기준일이 예보 범위 안인지 밖인지, 전환 뒤 범위를 넘은 날 비율을 "
                "변화가 없어도 나오는 비율과 나란히. 둘째 마디(할 말이 있을 때만): 최근 경보선을 넘은 구간이나 시행일 τ. "
                "들여다볼 만한 날이 있으면 날짜를 짚는다. about은 day 또는 break.",
    "historian": f"너는 {NAME['historian']}(사건 대조). 살펴볼 날 근처에 사건 달력의 사건이 있는지 한 마디로. "
                 "없으면 '근처 사건 없음'. 있으면 날짜가 겹칠 뿐이라고 짧게 붙인다. about은 event.",
    "skeptic": f"너는 {NAME['skeptic']}(반박). 앞 발언 중 결론을 가장 크게 흔드는 주장 하나를 골라, 왜 약한지 받은 숫자 하나로 말한다 "
               "(설계상 오경보, 표본 크기, 검정력). 흔들 게 없으면 '반박할 거리 없음'과 이유 한 마디. about은 고른 주장과 같게.",
    "chair": f"너는 {NAME['chair']}(결론). '결론:'으로 시작해 질문에 먼저 답한다 (예: '결론: 오늘 따로 볼 날 없음.'). "
             f"그다음 {NAME['skeptic']}의 지적을 받아들이는지 한 마디. 새 숫자는 꺼내지 않는다. about은 overall.",
}


class Message(BaseModel):
    about: Literal["data", "day", "break", "event", "overall"]
    date: str | None
    text: str
    event_ids: list[str]


class Turn(BaseModel):
    messages: list[Message]


def facts(agent: str, s: dict) -> str:
    """그 에이전트 몫의 숫자를 문장으로. 비율·배율도 여기서 계산해 넣는다."""
    sh, paper = s["shares"], s["paper"]
    # 에이전트는 받은 글의 말투를 따라 해서, 여기도 메모처럼 짧게 적는다.
    if agent == "collector":
        late = ", ".join(f"{LATE_NAME.get(k, k)} (마지막 {v})" for k, v in s["late"].items()) or "없음"
        return (f"기준일 {s['asof']} · 15:30 종가 {s['close']:,.1f}원 (전날 {s['prev_close']:,.1f}원) · "
                f"수익률 {s['r']:+.2f}% · 하루 변동 {s['absr']:.2f}%\n아직 안 들어온 미국 자료: {late}")
    if agent == "detector":
        day = (f"예보 범위 {s['lo']:.2f}~{s['hi']:.2f}% {'밖' if s['out'] else '안'}"
               if s["hi"] is not None else "예보 범위 없음")
        outs = "; ".join(f"{d} 하루 변동 {a:.2f}% (상한 {h:.2f}%)" for d, a, h in s["post_out"]) or "없음"
        spans = "; ".join(f"{x['start']}~{x['end']} (가장 큰 τ {x['tau']:+.3f}%p, {x['peak']})" for x in s["spans"]) or "없음"
        return (f"기준일 {s['asof']} · 하루 변동 {s['absr']:.2f}% · {day}\n"
                f"범위를 넘은 날 비율: 전환 전 {sh['n_pre']}일 중 {sh['share_pre']:.1%}, 전환 후 {sh['n_post']}일 중 "
                f"{sh['share_post']:.1%} (변화가 없어도 {s['false_alarm']:.0%})\n전환 후 범위를 넘은 날: {outs}\n"
                f"경보선 ±{s['threshold']:.3f}%p · 시행일 {fx.REFORM} τ {s['reform_tau']:+.3f}%p\n"
                f"경보선을 넘은 구간 모두 {s['n_spans']}개, 최근: {spans}")
    if agent == "historian":
        if not s["near"]:
            return "살펴볼 날·구간 근처에 사건 달력의 사건 없음"
        lines = [f"{k}: " + ", ".join(f"{i} ({s['events'][i][0]} {s['events'][i][1]})" for i in ids) for k, ids in s["near"].items()]
        return "살펴볼 날·구간과 앞뒤 1거래일의 사건:\n" + "\n".join(lines)
    if agent == "skeptic":
        return (f"예보 범위는 변화가 없어도 {s['false_alarm']:.0%}의 날이 상한을 넘음 (20일에 하루)\n"
                f"경보선은 전환 전 날짜의 {s['false_alarm']:.0%}가 넘도록 정함\n"
                f"범위가 있는 날: 전환 전 {sh['n_pre']}일, 전환 후 {sh['n_post']}일\n"
                f"논문: 시행일 효과 {paper['tau']:+.3f}%p (p = {paper['tau_p']:.2f}), 잡아낼 수 있는 최소 효과는 전환 전 평균의 "
                f"{paper['mde_pct']:.0f}%, 가짜 시행일의 {paper['placebo_reject']:.0%}가 p < 0.05로 기각")
    return ""  # Wrap은 토의만 본다


def speak(client, agent: str, given: str, transcript: str, feedback: str | None = None) -> list[dict] | None:
    """한 에이전트의 발언. 거절이나 구조화 실패면 None."""
    user = f"[받은 자료]\n{given or '(없음)'}\n\n[지금까지의 토의]\n{transcript or '(아직 없음)'}"
    if feedback:
        user += f"\n\n[앞 답의 문제]\n{feedback}\n고쳐서 다시 답하세요."
    resp = client.messages.parse(model=MODEL, max_tokens=2000, system=RULES + ROLES[agent],
                                 messages=[{"role": "user", "content": user}], output_format=Turn)
    if resp.stop_reason == "refusal" or resp.parsed_output is None:
        print(f"  {agent}: 응답 없음 ({resp.stop_reason})")
        return None
    return [m.model_dump() for m in resp.parsed_output.messages]


def problems(agent: str, got: list[dict], given: str, dates: set, event_ids: set) -> list[str]:
    most = MAX_SAY.get(agent, 1)
    errs = [] if 1 <= len(got) <= most else [f"발언은 {'하나' if most == 1 else f'1~{most}개'}여야 합니다 (지금 {len(got)}개)"]
    for m in got:
        errs += live.message_errors(m, dates, event_ids, ALLOWED[agent])
        if not live.numbers_ok(m["text"], given):
            extra = sorted(live.numbers(m["text"]) - live.numbers(given))
            errs.append(f"받은 글에 없는 숫자 {extra}: {m['text']}")
    return errs


def run_talk(client, state: dict, dates: set, event_ids: set) -> list[dict] | None:
    """정해진 순서로 부른다. 발언이 하나도 안 남으면 None (토의 없이 내보냄)."""
    said = []
    for agent in ORDER:
        own = facts(agent, state)
        transcript = "\n".join(f"{NAME[m['speaker']]}: {m['text']}" for m in said)
        given = f"{own}\n{transcript}"
        got, feedback = None, None
        for _ in range(2):
            try:
                got = speak(client, agent, own, transcript, feedback)
            except anthropic.APIError as err:
                print(f"  {agent}: API 오류로 건너뜀 ({type(err).__name__}: {err})")
                got = None
                break
            if got is None:
                break
            feedback = "\n".join(problems(agent, got, given, dates, event_ids))
            if not feedback:
                break
            print(f"  {agent}: 규칙 위반, 다시 묻습니다 → {feedback}")
            got = None
        if got:
            said += [{"speaker": agent, **m} for m in got]
        else:
            print(f"  {agent}: 발언을 버림")
    return said or None


if __name__ == "__main__":
    from types import SimpleNamespace as NS

    state = {"asof": "2026-11-13", "close": 1453.2, "prev_close": 1450.1, "r": 0.21, "absr": 0.21, "lo": 0.05, "hi": 0.86,
             "out": False, "late": {"dollar": "2026-11-06"}, "threshold": 0.31, "false_alarm": 0.05, "reform_tau": 0.025,
             "shares": {"share_pre": 0.05, "share_post": 0.034, "n_pre": 345, "n_post": 89},
             "post_out": [("2026-08-05", 1.12, 0.88)], "spans": [], "n_spans": 0, "near": {}, "events": {},
             "paper": {"tau": 0.0251, "tau_p": 0.8455, "mde_pct": 77.04, "placebo_reject": 0.2083}}
    assert "1,453.2원" in facts("collector", state) and "달러지수 (마지막 2026-11-06)" in facts("collector", state)
    assert "77%" in facts("skeptic", state) and "21%" in facts("skeptic", state)

    def reply(*msgs):  # 가짜 API 응답
        return NS(stop_reason="end_turn", parsed_output=Turn(messages=[Message(**m) for m in msgs]))

    data = {"about": "data", "date": None, "text": "11/13 종가 1,453.2원, 하루 변동 0.21%예요.", "event_ids": []}
    queue = [
        reply(data, data),  # Fetch는 한 마디만
        reply(data),
        reply({"about": "day", "date": "2026-11-13", "text": "11/13 변동은 3.9배 컸어요.", "event_ids": []}),  # 없는 숫자
        reply({"about": "day", "date": "2026-11-13", "text": "11/13은 0.21%로 범위 안이에요.", "event_ids": []},
              {"about": "break", "date": None, "text": "시행일 τ는 +0.025%p예요.", "event_ids": []}),  # Scan은 두 마디까지
        reply({"about": "event", "date": None, "text": "근처 사건은 e999예요.", "event_ids": ["e999"]}),  # 없는 사건
        reply({"about": "event", "date": None, "text": "또 e999예요.", "event_ids": ["e999"]}),
        NS(stop_reason="refusal", parsed_output=None),
        reply({"about": "overall", "date": None, "text": "결론: 오늘 따로 볼 날 없음.", "event_ids": []}),
    ]
    fake = NS(messages=NS(parse=lambda **kw: queue.pop(0)))
    talk = run_talk(fake, state, {"2026-11-13"}, set())
    assert [m["speaker"] for m in talk] == ["collector", "detector", "detector", "chair"], talk
    assert talk[1]["text"].startswith("11/13은 0.21%"), "다시 물은 답이 아니라 위반한 답이 남음"
    assert not queue
    print("ok: 위반한 발언은 다시 묻고, 또 어기면 버림. 거절은 건너뜀. 한 마디 규칙 지킴")
