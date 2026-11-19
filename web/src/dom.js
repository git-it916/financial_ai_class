// 글은 텍스트 노드로만 넣습니다. LLM과 사건 달력의 글에 HTML이 섞여 와도 글자 그대로 보입니다.
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** 누르면 그 날짜를 차트에서 보여 주는 단추. */
export const dateLink = (date, onPick) => el("button", { type: "button", className: "link", onclick: () => onPick(date) }, date);
