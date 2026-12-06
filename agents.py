"""연구실 토의: 에이전트 5명을 정해진 순서로 따로 부른다.

숫자는 live.talk_state가 미리 계산해 글로 주고, 에이전트는 받은 글 안에서만 말한다.
받지 않은 숫자나 달력에 없는 사건이 나오면 한 번 다시 묻고, 또 어기면 그 발언을 버린다 (사양).
`python agents.py`는 API를 부르지 않고 가짜 응답으로 점검한다.
API 키가 없으면 로그인된 `claude` CLI로 부른다 (ClaudeCLI).
"""
import json
import subprocess
import tempfile
from types import SimpleNamespace
from typing import Literal

import anthropic
from pydantic import BaseModel, ValidationError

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
RULES = """너는 원/달러 변동성 대시보드 팀 채널에서 보고하는 에이전트다. 읽는 사람은 이 연구를 처음 보는 사람이다.
토의가 답할 질문: "최신 자료로 봐도 24시간 거래 뒤 원/달러 변동이 커졌나? 최근 눈여겨볼 날이 있나?"
발언마다 질문에 보탬이 되는 사실 하나와 그 뜻을 말한다. 숫자만 읽지 말고, 받은 비교 기준과 나란히 놓아 큰지 작은지까지 말한다.

말투
- 팀 슬랙처럼 짧게 해요체. 발언 하나에 80자 안쪽 (Wrap만 120자).
- 날짜는 8/5, 11/19처럼 쓴다. 기호 τ, |r|은 쓰지 않고 '수준 변화', '하루 변동'이라고 한다.
- 인사, 맞장구, 감탄, 앞 사람 말 되풀이를 하지 않는다. "~것으로 보입니다", "~라고 할 수 있습니다" 같은 돌려 말하기도 하지 않는다.
  나쁜 예: "최근 하루 변동 평균은 0.38%입니다." (비교가 없어 뜻을 모름)
  좋은 예: "최근 한 달 평균 0.38%로 전환 전 0.47%보다 조용해요."

지킬 것
- 숫자는 [받은 자료]와 [지금까지의 토의]에 있는 것만 그대로 쓴다. 새로 계산하거나 반올림을 바꾸지 않는다.
- 사건은 [받은 자료]에 id가 있는 것만 말하고, 그 id를 event_ids에 넣는다. 사건을 원인이라고 단정하지 않는다.
- 지난 움직임은 말해도 되지만 환율 방향을 예측하거나 투자·환전 조언을 하지 않는다.
- about: data(받은 자료), day(특정 거래일), break(수준 변화·최근 평균 비교), event(사건 달력), overall(결론).
  about이 day이면 date에 그 거래일(YYYY-MM-DD)을, 아니면 null을 넣는다.
"""
ROLES = {
    "collector": f"너는 {NAME['collector']}(수집). 오늘 하루를 한 마디로: 몇 % 움직였고 최근 1년에서 조용한 편인지 큰 편인지. "
                 "시행일 뒤 환율 수준이 얼마나 바뀌었는지는 지난 사실로 덧붙여도 된다. about은 data.",
    "detector": f"너는 {NAME['detector']}(탐지). 첫 마디: 최근 20거래일 평균을 전환 전 평균과 비교해 커졌는지, "
                "그 기간 상한을 넘은 날 수를 변화가 없어도 나오는 수와 비교. 오늘이 상한을 넘었으면 그날을 about day로 짚는다. "
                "둘째 마디(할 말이 있을 때만): 시행일 뒤 경보선을 넘은 구간이 있는지, 수준 변화가 언제까지 계산됐는지. "
                "about은 day 또는 break.",
    "historian": f"너는 {NAME['historian']}(사건 대조). 최근 사건 날 시장이 실제로 크게 움직였는지 한 마디 "
                 "(그날 하루 변동을 최근 평균과 비교). 사건이 없으면 그렇다고 하고, 가장 크게 움직인 날 근처도 비었는지 말한다. "
                 "about은 event.",
    "skeptic": f"너는 {NAME['skeptic']}(반박). 지금까지 나온 결론이 틀릴 수 있는 가장 그럴듯한 이유 하나를 받은 숫자로 말한다. "
               "후보: 큰 날 하나가 평균을 움직였는지, 20거래일은 짧다는 점, 이 자료로 잡을 수 있는 최소 효과, 아직 계산 안 된 기간. "
               "지금 상황에 가장 맞는 하나만. about은 그 이유가 가리키는 것.",
    "chair": f"너는 {NAME['chair']}(결론). 두 문장만 쓴다. 첫 문장은 '결론:'으로 시작해 질문에 답하고 논문 결론과 같은 방향인지, "
             f"{NAME['skeptic']}의 지적을 반영해서. 둘째 문장은 '다음에 볼 것:'으로, 토의에 나온 날짜나 지표 하나를 구체적으로. "
             "앞 발언을 되풀이하지 않는다. 숫자는 꼭 필요할 때만. about은 overall.",
}


class Message(BaseModel):
    about: Literal["data", "day", "break", "event", "overall"]
    date: str | None
    text: str
    event_ids: list[str]


class Turn(BaseModel):
    messages: list[Message]


class ClaudeCLI:
    """API 키 대신 터미널에 로그인된 claude CLI로 부른다. anthropic 클라이언트의 messages.parse와 같은 모양으로 돌려준다.

    설정·MCP·도구를 다 끄고 부른다. 안 끄면 사용자 설정과 메모리가 딸려 들어가 한 번에 5만 토큰쯤 든다.
    """

    def __init__(self, exe: str = "claude"):
        self.exe = exe
        self.messages = self

    def parse(self, model: str, max_tokens: int, system: str, messages: list[dict], output_format):
        cmd = [self.exe, "-p", "--model", model, "--system-prompt", system, "--tools", "",
               "--setting-sources", "", "--strict-mcp-config", "--output-format", "json",
               "--json-schema", json.dumps(output_format.model_json_schema(), ensure_ascii=False)]
        fail = SimpleNamespace(stop_reason="error", parsed_output=None)
        try:  # 작업 폴더의 CLAUDE.md를 읽지 않게 임시 폴더에서 돈다
            out = subprocess.run(cmd, input=messages[0]["content"], capture_output=True, text=True,
                                 encoding="utf-8", timeout=300, cwd=tempfile.gettempdir())
            res = json.loads(out.stdout)
        except (subprocess.TimeoutExpired, json.JSONDecodeError) as err:
            print(f"  claude CLI 실패: {type(err).__name__}")
            return fail
        if res.get("is_error") or res.get("structured_output") is None:
            print(f"  claude CLI 실패: {str(res.get('result'))[:200]}")
            return fail
        try:
            return SimpleNamespace(stop_reason="end_turn", parsed_output=output_format.model_validate(res["structured_output"]))
        except ValidationError as err:
            print(f"  claude CLI 응답 형식 오류: {err.error_count()}건")
            return fail


def facts(agent: str, s: dict) -> str:
    """그 에이전트 몫의 숫자와 비교 기준. 큰지 작은지 같은 판정도 코드가 붙인다 (에이전트가 잘못 읽지 않게).
    에이전트는 받은 글의 말투를 따라 하므로 메모처럼 짧게 적는다."""
    sh, paper, rc = s["shares"], s["paper"], s["recent"]
    window = f"최근 {rc['n']}거래일({rc['start']}~{s['asof']})"
    if agent == "collector":
        q = s["quiet_pct"]
        feel = "조용한 편" if q < 40 else "큰 편" if q > 70 else "보통"
        lines = [f"기준일 {s['asof']} · 15:30 종가 {s['close']:,.1f}원 · 수익률 {s['r']:+.2f}% · 하루 변동 {s['absr']:.2f}%",
                 f"최근 1년(250거래일) 가운데 오늘보다 작게 움직인 날 {q}% → {feel}",
                 f"환율 수준(하루 변동과 다른 얘기): 시행일 {fx.REFORM} {s['close_reform']:,.1f}원 → 오늘 {s['close']:,.1f}원, "
                 f"원/달러 {s['chg_reform']:+.1f}% ({'원화 강세' if s['chg_reform'] < 0 else '원화 약세'}, 지난 움직임)"]
        if s["vix_late"]:
            lines.append(f"오늘 예보 범위 없음: VIX가 {s['vix_late']}까지만 들어옴")
        return "\n".join(lines)
    if agent == "detector":
        today = ("예보 범위 없음" if s["hi"] is None
                 else f"예보 상한 {s['hi']:.2f}% {'넘음' if s['out'] else '안'}")
        spans = "; ".join(f"{x['start']}~{x['end']} (최대 {x['tau']:+.3f}%p)" for x in s["spans_post"]) or "없음"
        return "\n".join([
            f"오늘 {s['asof']}: 하루 변동 {s['absr']:.2f}%, {today}",
            f"{window} 평균 하루 변동 {rc['mean']:.2f}% · 전환 전 60거래일 평균 {rc['pre_mean']:.2f}% · 전환 후 전체 평균 "
            f"{rc['post_mean']:.2f}% → 최근이 전환 전보다 {'큼' if rc['mean'] > rc['pre_mean'] else '작음'}",
            f"{window} 상한을 넘은 날 {rc['n_out']}일 (변화가 없어도 {rc['expected_out']:.0f}일쯤)",
            f"상한을 넘은 날 비율: 전환 후 {sh['share_post']:.1%} ({sh['n_post']}일 중), 전환 전 {sh['share_pre']:.1%} "
            f"({sh['n_pre']}일 중), 변화가 없어도 {s['false_alarm']:.0%}",
            f"시행일 뒤 경보선(±{s['threshold']:.3f}%p)을 넘은 구간: {spans}",
            f"시행일 수준 변화 {s['reform_tau']:+.3f}%p (경보선 안) · 수준 변화는 {s['tau_last']}까지 계산됨 "
            "(그 뒤 날짜는 60거래일 자료가 쌓여야 나옴)",
        ])
    if agent == "historian":
        evs = [f"- {x['id']} {x['date']} {x['event']} → 반영일 {x['day']} 하루 변동 {x['absr']:.2f}% "
               f"({'최근 평균보다 큼' if x['absr'] > rc['mean'] else '최근 평균 이하'}, 예보 상한 {'넘음' if x['out'] else '안'})"
               for x in s["events_recent"]] or ["- 없음"]
        near = ", ".join(f"{i} {s['events'][i][1]}" for i in s["near_top"]) or "없음"
        return "\n".join([f"{window} 사건 달력 (최근 평균 하루 변동 {rc['mean']:.2f}%):", *evs,
                          f"{window} 가장 크게 움직인 날 {rc['top']} {rc['top_absr']:.2f}% · 그 앞뒤 1거래일 사건: {near}"])
    if agent == "skeptic":
        return "\n".join([
            f"{window} 평균 {rc['mean']:.2f}% · 가장 큰 날 {rc['top']}({rc['top_absr']:.2f}%)을 빼면 {rc['mean_ex_top']:.2f}%",
            f"상한을 넘는 날은 변화가 없어도 {s['false_alarm']:.0%} ({rc['n']}일이면 {rc['expected_out']:.0f}일쯤)",
            f"논문: 이 자료로 잡을 수 있는 최소 효과는 전환 전 평균의 {paper['mde_pct']:.0f}% · "
            f"가짜 시행일의 {paper['placebo_reject']:.0%}가 p < 0.05로 기각",
            f"수준 변화는 {s['tau_last']}까지만 계산됨",
        ])
    return (f"논문 결론: 시행 전후 하루 변동 차이 {paper['tau']:+.3f}%p (p = {paper['tau_p']:.2f}) → 커졌다는 증거 없음"
            if agent == "chair" else "")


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

    state = {"asof": "2026-11-13", "close": 1453.2, "r": 0.21, "absr": 0.21, "hi": 0.86, "out": False, "vix_late": None,
             "quiet_pct": 31, "close_reform": 1527.6, "chg_reform": -4.9,
             "recent": {"n": 20, "start": "2026-10-16", "mean": 0.38, "pre_mean": 0.47, "post_mean": 0.45, "top": "2026-11-02",
                        "top_absr": 1.02, "mean_ex_top": 0.35, "n_out": 0, "expected_out": 1.0},
             "threshold": 0.31, "false_alarm": 0.05, "reform_tau": 0.025, "spans_post": [], "tau_last": "2026-08-14",
             "shares": {"share_pre": 0.05, "share_post": 0.034, "n_pre": 345, "n_post": 89},
             "events_recent": [], "near_top": [], "events": {},
             "paper": {"tau": 0.0251, "tau_p": 0.8455, "mde_pct": 77.04, "placebo_reject": 0.2083}}
    assert "1,453.2원" in facts("collector", state) and "조용한 편" in facts("collector", state)
    assert "작음" in facts("detector", state) and "0.47%" in facts("detector", state)
    assert "77%" in facts("skeptic", state) and "21%" in facts("skeptic", state) and "0.35%" in facts("skeptic", state)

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
