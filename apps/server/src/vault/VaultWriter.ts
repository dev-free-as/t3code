// oxlint-disable effecttsgo/node-builtin-import -- file descriptor checks, O_NOFOLLOW and fsync must target the same open file.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
// oxlint-enable effecttsgo/node-builtin-import
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../config.ts";
import { sensitive } from "../memory/memoryText.ts";
import { chatProject } from "../project/chatProject.ts";
import { parseProjectNote } from "./projectNote.ts";

type Row = {
  sequence: number;
  profile_id: string;
  thread_id: string;
  kind: string;
  source_id: string;
  stamp: string;
  text: string | null;
};
const digest = (value: string) => NodeCrypto.createHash("sha256").update(value).digest("hex");

const vaultSensitive =
  /-----BEGIN [^-]*PRIVATE KEY-----|\b(?:bearer|authorization|cookie|password|passwd|api[_-]?key|token|secret)\b|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{8,}|[A-Za-z0-9_-]{40,}/iu;

function containsSecret(text: string) {
  const normalized = text.normalize("NFKC");
  return sensitive.test(normalized) || vaultSensitive.test(normalized);
}

// Never render Markdown provided by a conversation as embeds or active links.
function filtered(text: string) {
  if (containsSecret(text)) return "[sensitive message omitted]";
  return text
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu, "[email]")
    .replace(/https?:\/\/\S+/giu, "[url]")
    .replace(/\+?\d[\d ().-]{8,}\d/gu, "[phone]")
    .replaceAll("\r", "")
    .split("\n")
    .map((line) => "    " + line)
    .join("\n");
}

async function vaultDirectory(stateDir: string, profileId: string, parts: string[]) {
  let dir = await NodeFSP.realpath(stateDir);
  for (const part of ["Vault", "Profiles", digest(profileId), ...parts]) {
    dir = NodePath.join(dir, part);
    await NodeFSP.mkdir(dir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    const stat = await NodeFSP.lstat(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (await NodeFSP.realpath(dir)) !== dir)
      throw new Error("Unsafe vault directory");
  }
  return dir;
}

async function append(stateDir: string, row: Row) {
  const dir = await vaultDirectory(stateDir, row.profile_id, ["Sessions"]);
  const id = digest(row.thread_id);
  const path = NodePath.join(dir, id + ".md");
  const header = "<!-- OCEV generated session " + id + " -->\n";
  const key = digest(
    [row.profile_id, row.thread_id, row.source_id, row.kind, row.stamp].join("\0"),
  );
  const end = "<!-- ocev:" + key + " -->\n";
  const stamp = row.stamp.replace(/[^0-9T:.Z+-]/gu, "");
  const block =
    "\n## " +
    stamp +
    " · " +
    row.kind +
    "\n\n" +
    (row.text === null ? "" : filtered(row.text) + "\n\n") +
    end;
  const flags =
    NodeFS.constants.O_RDWR | NodeFS.constants.O_APPEND | (NodeFS.constants.O_NOFOLLOW ?? 0);
  const file = await NodeFSP.open(
    path,
    flags | NodeFS.constants.O_CREAT | NodeFS.constants.O_EXCL,
    0o600,
  ).catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
    const stat = await NodeFSP.lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1)
      throw new Error("Unsafe vault file");
    return NodeFSP.open(path, flags);
  });
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || (await NodeFSP.realpath(path)) !== path)
      throw new Error("Unsafe vault target");
    // Only append to files with our header and a complete receipt at the end.
    const head = Buffer.alloc(header.length);
    const tail = Buffer.alloc(Math.min(stat.size, end.length));
    await file.read(head, 0, head.length, 0);
    await file.read(tail, 0, tail.length, stat.size - tail.length);
    if (
      stat.size &&
      (head.toString() !== header || !/^<!-- ocev:[a-f0-9]{64} -->\n$/u.test(tail.toString()))
    )
      throw new Error("Vault note edited");
    if (tail.toString() !== end) await file.appendFile((stat.size ? "" : header) + block);
    await file.sync();
  } finally {
    await file.close();
  }
}

type Project = { profile_id: string; project_id: string; title: string };

function fileLabel(value: string) {
  return Array.from(
    value
      .replace(/[^\p{L}\p{N} -]+/gu, " ")
      .replace(/\s+/gu, " ")
      .trim(),
  )
    .slice(0, 48)
    .join("")
    .trimEnd();
}

function projectFolder(row: Project) {
  const title = row.title.normalize("NFKC");
  const safe = filtered(title).trim() === title;
  const label = safe ? fileLabel(title) : "";
  return (label || "Project") + " - " + digest(row.project_id).slice(0, 20);
}

async function writeProjectNote(stateDir: string, row: Project & { text: string; stamp: string }) {
  const note = parseProjectNote(row.text);
  if (!note) return;
  if (containsSecret(row.text)) return;
  const body = filtered(note.summary.normalize("NFKC"));
  const dir = await vaultDirectory(stateDir, row.profile_id, [
    "Projects",
    projectFolder(row),
    note.category,
  ]);
  const target = NodePath.join(
    dir,
    (fileLabel(body) || note.category) + " - " + digest(body).slice(0, 24) + ".md",
  );
  const temp = NodePath.join(dir, "." + NodeCrypto.randomUUID() + ".tmp");
  const file = await NodeFSP.open(temp, "wx", 0o600);
  try {
    await file.writeFile(
      "# " + note.category + " · " + row.stamp.replace(/[^0-9T:.Z+-]/gu, "") + "\n\n" + body + "\n",
    );
    await file.sync();
    // Publish a complete note only once. A replay never opens a user's existing file.
    await NodeFSP.link(temp, target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  } finally {
    await file.close();
    await NodeFSP.unlink(temp);
  }
}

const flushProjects = Effect.fn("VaultWriter.flushProjects")(function* (stateDir: string) {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* sql<Project>`
    SELECT v.* FROM vault_projects v
    JOIN profile_projects b USING(profile_id,project_id)
    JOIN workspace_profiles p ON p.id=v.profile_id
    JOIN projection_projects j ON j.project_id=v.project_id
    WHERE v.next_try BETWEEN 0 AND unixepoch() AND j.deleted_at IS NULL AND p.archived=0
      AND json_type(p.settings_json,'$.obsidianEnabled')='true'
    ORDER BY v.next_try LIMIT 16`;
  for (const row of projects) {
    const ok = yield* Effect.tryPromise(() =>
      vaultDirectory(stateDir, row.profile_id, ["Projects", projectFolder(row)]),
    ).pipe(Effect.isSuccess);
    yield* sql`UPDATE vault_projects SET next_try=CASE WHEN ${ok ? 1 : 0} THEN -1 ELSE unixepoch()+60 END
      WHERE profile_id=${row.profile_id} AND project_id=${row.project_id}`;
  }
  const notes = yield* sql<Project & { sequence: number; stamp: string; text: string; request: string | null }>`
    SELECT v.*,n.sequence,q.stamp,json_extract(m.payload_json,'$.text') AS text,
      (SELECT json_extract(u.payload_json,'$.text') FROM orchestration_v2_projection_messages u
       WHERE u.thread_id=m.thread_id AND u.run_id=m.run_id AND u.role='user'
       ORDER BY u.created_at DESC LIMIT 1) AS request
    FROM vault_project_notes n JOIN vault_outbox q USING(sequence)
    JOIN workspace_profile_threads w ON w.thread_id=q.thread_id AND w.profile_id=q.profile_id
    JOIN vault_projects v ON v.profile_id=q.profile_id AND v.project_id=n.project_id
    JOIN profile_projects binding ON binding.project_id=v.project_id AND binding.profile_id=v.profile_id
    JOIN workspace_profiles p ON p.id=v.profile_id
    JOIN projection_projects j ON j.project_id=v.project_id
    JOIN orchestration_v2_projection_messages m ON m.message_id=q.source_id AND m.thread_id=q.thread_id
      AND m.role='assistant' AND m.streaming=0 AND m.updated_at=q.stamp
    WHERE n.next_try BETWEEN 0 AND unixepoch() AND j.deleted_at IS NULL AND p.archived=0
      AND json_type(p.settings_json,'$.obsidianEnabled')='true'
    ORDER BY n.next_try,n.sequence LIMIT 16`;
  for (const row of notes) {
    // The first reply can reach the vault before the workspace becomes idle.
    let destination: Project = row;
    if (row.title === "No project" && row.request) {
      const choices = yield* sql<Project & { original: string }>`
        SELECT v.profile_id,v.project_id,j.title,v.title AS original
        FROM vault_projects v JOIN profile_projects b USING(profile_id,project_id)
        JOIN projection_projects j USING(project_id)
        WHERE v.profile_id=${row.profile_id} AND v.project_id<>${row.project_id}
          AND j.deleted_at IS NULL AND j.archived_at IS NULL`;
      const match = chatProject(row.request, choices);
      if (match) destination = { ...match, title: match.original };
    }
    const ok = yield* Effect.tryPromise(() => writeProjectNote(stateDir, { ...row, ...destination })).pipe(
      Effect.isSuccess,
    );
    yield* sql`UPDATE vault_project_notes SET next_try=CASE WHEN ${ok ? 1 : 0} THEN -1 ELSE unixepoch()+60 END
      WHERE sequence=${row.sequence}`;
  }
});

// The first unfinished event per thread blocks later events, including after a crash
// between syncing Markdown and acknowledging SQLite. A failed note cannot block other threads.
export const flush = Effect.fn("VaultWriter.flush")(function* (stateDir: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Row>`
    SELECT q.*,json_extract(m.payload_json,'$.text') AS text
    FROM vault_outbox q JOIN workspace_profiles p ON p.id=q.profile_id
    JOIN workspace_profile_threads w ON w.thread_id=q.thread_id AND w.profile_id=q.profile_id
    LEFT JOIN orchestration_v2_projection_messages m ON q.kind IN ('user','assistant')
      AND m.message_id=q.source_id AND m.thread_id=q.thread_id AND m.role=q.kind AND m.streaming=0
    WHERE q.next_try BETWEEN 0 AND unixepoch() AND p.archived=0
      AND json_extract(p.settings_json,'$.obsidianEnabled')=1
      AND NOT EXISTS(SELECT 1 FROM vault_outbox prev WHERE prev.thread_id=q.thread_id
        AND prev.sequence<q.sequence AND prev.next_try>=0)
    ORDER BY q.sequence LIMIT 16`;
  for (const row of rows) {
    const ok = yield* Effect.tryPromise({
      try: () => append(stateDir, row),
      catch: () => "VaultWriteFailed" as const,
    }).pipe(Effect.isSuccess);
    if (ok) yield* sql`UPDATE vault_outbox SET next_try=-1 WHERE sequence=${row.sequence}`;
    else
      yield* sql`UPDATE vault_outbox SET attempts=attempts+1,
      next_try=unixepoch()+min(3600,5*(1<<min(attempts,10))) WHERE sequence=${row.sequence}`;
  }
  yield* flushProjects(stateDir);
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    yield* flush(stateDir).pipe(
      Effect.catch(() => Effect.logWarning("Vault outbox unavailable; retrying")),
      Effect.andThen(Effect.sleep("2 seconds")),
      Effect.forever,
      Effect.forkScoped,
    );
  }),
);
