import { validMemory } from "../memory/memoryText.ts";

const categories = ["수정", "개발", "설계", "운영", "조사", "기타"] as const;
const prefix = "Obsidian · ";

export const projectNoteInstructions =
  "\n\nWhen the user explicitly asks to create a T3 project, check t3_project_list and reuse a unique matching project or use t3_project_create with the requested name. Never create one from a mere mention. A No project chat can switch to the named project after this turn finishes.\n\nThis profile saves project memory to Obsidian. When work yields a durable decision, fix or implementation detail, end your final answer with two plain lines. On the first write '" +
  prefix +
  "' followed by one category (" +
  categories.join(", ") +
  "). On the second write one concise sentence in the user's language summarizing the change and its reason or verification for future work. Omit the footer for routine replies, sensitive work, or when it would conflict with the user’s requested output or privacy preferences. Never include credentials, personal information, links or paths.";

export function parseProjectNote(text: string) {
  const lines = text.trimEnd().split(/\r?\n/u);
  const heading = lines.at(-2)?.trim();
  const category = categories.find((name) => heading === prefix + name);
  const summary = lines.at(-1)?.trim();
  return category && summary && summary.length <= 600 && validMemory(summary)
    ? { category, summary }
    : undefined;
}
