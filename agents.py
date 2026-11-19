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
    {"id": "collector", "name": "모아", "role": "수집"},
    {"id": "detector", "name": "살피", "role": "탐지"},
    {"id": "historian", "name": "대조", "role": "사건 대조"},
    {"id": "skeptic", "name": "의심", "role": "반박"},
    {"id": "chair", "name": "정리", "role": "요약"},
]
NAME = {a["id"]: a["name"] for a in AGENTS}
ALLOWED = {"collector": {"data"}, "detector": {"day", "break"}, "historian": {"event"},
           "skeptic": {"data", "day", "break", "event"}, "chair": {"overall"}}
ORDER = ["collector", "detector", "historian", "skeptic", "detector", "chair"]

RULES = """너는 원/달러 변동성 대시보드의 연구실에서 토의하는 에이전트다. 지킬 것:
- 한국어 합니다체. 발언은 1~2개, 발언마다 120자 이내.
- 숫자는 [받은 자료]와 [지금까지의 토의]에 있는 것만 그대로 쓴다. 새로 계산하거나 반올림을 바꾸지 않는다. 날짜도 숫자다.
- 사건은 [받은 자료]에 id가 있는 것만 말하고, 그 id를 event_ids에 넣는다. 사건을 원인이라고 단정하지 않는다.
- 환율의 방향을 예측하거나 투자·환전 조언을 하지 않는다.
- 인사, 맞장구, 감탄 없이 바로 내용을 말한다.
- about: data(받은 자료), day(특정 거래일의 변동), break(수준 변화와 경보선), event(사건 달력), overall(종합).
  about이 day이면 date에 그 거래일(YYYY-MM-DD)을, 아니면 null을 넣는다.
"""
ROLES = {
    "collector": "너는 모아(수집). 기준일의 종가와 하루 변동, 아직 안 올라온 자료를 짧게 보고한다. about은 data.",
    "detector": "너는 살피(탐지). 최근 거래일이 예보 범위를 넘었는지, 범위를 넘은 날의 비율, 경보선과 시행일의 τ를 말한다. "
                "about은 day 또는 break. 반박을 받았으면 받은 자료로 답한다.",
    "historian": "너는 대조(사건 대조). 살펴볼 날 근처에 사건 달력의 사건이 있는지 말한다. 없으면 없다고 한다. about은 event.",
    "skeptic": "너는 의심(반박). 앞 발언 하나를 골라, 오경보율과 표본 크기, 논문의 검정력 한계로 반박한다.",
    "chair": "너는 정리(요약). 토의를 한두 문장으로 종합한다. 새 숫자를 꺼내지 않는다. about은 overall.",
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
    if agent == "collector":
        late = ", ".join(f"{k} (마지막 {v})" for k, v in s["late"].items()) or "없음"
        return (f"기준일 {s['asof']}. 15:30 종가 {s['close']:,.1f}원, 전 거래일 {s['prev_close']:,.1f}원, "
                f"수익률 {s['r']:+.2f}%, 하루 변동 {s['absr']:.2f}%. 아직 안 올라온 미국 자료: {late}.")
    if agent == "detector":
        day = (f"예보 범위 {s['lo']:.2f}~{s['hi']:.2f}%를 {'넘었습니다' if s['out'] else '넘지 않았습니다'}"
               if s["hi"] is not None else "예보 범위가 없습니다")
        outs = "; ".join(f"{d} 하루 변동 {a:.2f}% (상한 {h:.2f}%)" for d, a, h in s["post_out"]) or "없음"
        spans = "; ".join(f"{x['start']}~{x['end']} (가장 큰 τ {x['tau']:+.3f}%p, {x['peak']})" for x in s["spans"]) or "없음"
        return (f"최근 거래일 {s['asof']}: 하루 변동 {s['absr']:.2f}%, {day}. "
                f"범위를 넘은 날 비율: 전환 전 {sh['n_pre']}일 중 {sh['share_pre']:.1%}, 전환 후 {sh['n_post']}일 중 "
                f"{sh['share_post']:.1%} (설계상 {s['false_alarm']:.0%}). 전환 후 범위를 넘은 날: {outs}. "
                f"경보선 ±{s['threshold']:.3f}%p. 시행일 {fx.REFORM}의 τ {s['reform_tau']:+.3f}%p. "
                f"경보선을 넘은 구간은 모두 {s['n_spans']}개, 최근 것: {spans}.")
    if agent == "historian":
        if not s["near"]:
            return "살펴볼 날과 구간 근처에 사건 달력의 사건이 없습니다."
        lines = [f"{k}: " + ", ".join(f"{i} ({s['events'][i][0]} {s['events'][i][1]})" for i in ids) for k, ids in s["near"].items()]
        return "살펴볼 날·구간과 그 근처(앞뒤 1거래일) 사건:\n" + "\n".join(lines)
    if agent == "skeptic":
        return (f"범위는 설계상 {s['false_alarm']:.0%}의 날이 상한을 넘습니다 (20일에 하루). "
                f"경보선은 전환 전 날짜의 {s['false_alarm']:.0%}가 넘도록 잡았습니다. "
                f"범위가 있는 날: 전환 전 {sh['n_pre']}일, 전환 후 {sh['n_post']}일. "
                f"논문: 시행일 효과 {paper['tau']:+.3f}%p (p = {paper['tau_p']:.2f}), 최소검출효과는 전환 전 평균의 "
                f"{paper['mde_pct']:.0f}%, 가짜 시행일의 {paper['placebo_reject']:.0%}가 p < 0.05로 기각.")
    return ""  # chair는 토의만 본다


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
    errs = [] if 1 <= len(got) <= 2 else [f"발언은 1~2개여야 합니다 (지금 {len(got)}개)"]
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
    assert "1,453.2원" in facts("collector", state) and "dollar (마지막 2026-11-06)" in facts("collector", state)
    assert "77%" in facts("skeptic", state) and "21%" in facts("skeptic", state)

    def reply(*msgs):  # 가짜 API 응답
        return NS(stop_reason="end_turn", parsed_output=Turn(messages=[Message(**m) for m in msgs]))

    queue = [
        reply({"about": "data", "date": None, "text": "11월 13일 종가는 1,453.2원입니다.", "event_ids": []}),
        reply({"about": "day", "date": "2026-11-13", "text": "13일 변동은 3.9배 컸습니다.", "event_ids": []}),  # 없는 숫자
        reply({"about": "day", "date": "2026-11-13", "text": "13일 변동 0.21%는 범위 안입니다.", "event_ids": []}),
        reply({"about": "event", "date": None, "text": "근처 사건은 e999입니다.", "event_ids": ["e999"]}),  # 없는 사건
        reply({"about": "event", "date": None, "text": "또 e999입니다.", "event_ids": ["e999"]}),
        NS(stop_reason="refusal", parsed_output=None),
        reply({"about": "break", "date": None, "text": "시행일 τ는 +0.025%p입니다.", "event_ids": []}),
        reply({"about": "overall", "date": None, "text": "새로 살펴볼 날은 없습니다.", "event_ids": []}),
    ]
    fake = NS(messages=NS(parse=lambda **kw: queue.pop(0)))
    talk = run_talk(fake, state, {"2026-11-13"}, set())
    assert [m["speaker"] for m in talk] == ["collector", "detector", "detector", "chair"], talk
    assert talk[1]["text"].startswith("13일 변동 0.21%"), "다시 물은 답이 아니라 위반한 답이 남음"
    assert not queue
    print("ok: 위반한 발언은 다시 묻고, 또 어기면 버림. 거절은 건너뜀")
