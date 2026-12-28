import { expect, test } from "vitest";
import { chatProject } from "./chatProject.ts";

test("only routes a clear project request", () => {
  const bot = { title: "이드봇" };
  const list = [bot, { title: "Web" }];
  for (const message of [
    "이드봇 개발해줘",
    "이드봇 프로젝트 만들어줘",
    "새 프로젝트 이드봇 생성",
    "이드봇으로 이동해줘",
    "이드봇에서 오류 확인",
  ]) {
    expect(chatProject(message, list)).toBe(bot);
  }
  for (const message of [
    "이드봇 프로젝트로 옮기지 마",
    "이드봇이랑 Web 비교",
    "이드봇 프로젝트와 Web 작업",
    "이드봇2 수정",
    "예시로 이드봇 개발",
    "이드봇 프로젝트 가능해?",
  ]) {
    expect(chatProject(message, list)).toBeUndefined();
  }
  expect(chatProject("이드봇 수정", [bot, bot])).toBeUndefined();
});
