export function chatProject<T extends { title: string }>(text: string, projects: readonly T[]) {
  const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase();
  const request = normalize(text);
  if (
    request.length > 1500 ||
    /하지\s*마|말고|마세요|옮기지|이동하지|비교|어떻게|가능해|뭐야|알려|삭제|지워|안\s*돼|[?]|\b(?:don't|do not|compare|how to)\b/u.test(
      request,
    )
  )
    return;
  if (
    !/(?:개발|수정|작업|버그|오류|고쳐|만들|생성|열어|들어가|이동|옮겨|전환|구현|추가|진행|배포|고치|시작|해줘|봐줘|점검|확인|[:：]|\b(?:create|open|switch|move|fix|build|update)\b)/u.test(
      request,
    )
  )
    return;
  const candidates = projects.filter(({ title }) => {
    const name = normalize(title);
    if (!name || name === "no project") return false;
    const index = request.indexOf(name);
    if (index < 0) return false;
    const before = request.slice(0, index).trim();
    const after = request.slice(index + name.length);
    return (
      /^(?:(?:새|기존|신규|이번|이름은|프로젝트|이|채팅을?|대화를?|채팅에서|지금|새로|t3|create|new|a|project|open|switch|to|move|this|chat)\s*)*["'‘“`]?$/u.test(
        before,
      ) &&
      /^(?:["'’”`]?\s*(?:프로젝트|이라는 프로젝트|라는 프로젝트|에서|으로|에\s|를\s|을\s|로\s|개발|수정|작업|버그|오류|고쳐|만들|생성|열어|들어가|기능|추가|점검|배포|확인|구현|\s*[:：]|$)|\s+(?:project|fix|build|update)\b)/u.test(
        after,
      )
    );
  });
  if (candidates.length !== 1) return;
  const selected = candidates[0];
  if (!selected) return;
  const rest = request.replace(normalize(selected.title), "");
  if (projects.some((p) => p !== selected && rest.includes(normalize(p.title)))) return;
  return selected;
}
