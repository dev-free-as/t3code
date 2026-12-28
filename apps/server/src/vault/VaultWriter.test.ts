import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../persistence/Migrations.ts";
import { flush } from "./VaultWriter.ts";

it.effect(
  "resumes after a failed vault write and an interrupted receipt without duplicating notes",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "ocev-vault-" });
      const db = () => NodeSqliteClient.layer({ filename: path.join(dir, "state.sqlite") });
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
    VALUES ('p','Existing','/work','[]','2026-02-01','2026-02-01')`;
        yield* sql`INSERT INTO orchestration_v2_projection_threads
      (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES ('../t','p','Existing','codex','default','default','2026-02-01','2026-02-01','{}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages
      (message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
      VALUES ('old','../t','user',0,'1','1','{"text":"private"}')`;
        yield* sql`UPDATE workspace_profiles SET settings_json='{"obsidianEnabled":true}'`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages
      (message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
      VALUES ('a','../t','user',0,'2','2','{"text":"hello"}'),
      ('b','../t','assistant',1,'3','3','{"text":"partial"}'),
      ('c','../t','tool',0,'4','4','{"text":"tool output"}')`;
        yield* sql`UPDATE orchestration_v2_projection_messages SET streaming=0,payload_json='{"text":"Bearer abc123"}' WHERE message_id='b'`;
        yield* flush(path.join(dir, "unavailable"));
        assert.deepEqual(
          (yield* sql<{
            attempts: number;
          }>`SELECT attempts FROM vault_outbox ORDER BY sequence`).map((r) => r.attempts),
          [1, 0],
        );
      }).pipe(Effect.provide(db()));
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE vault_outbox SET next_try=0`;
        yield* flush(dir);
        yield* sql`UPDATE vault_outbox SET next_try=0 WHERE source_id='a'`;
        yield* flush(dir);
        yield* flush(dir);
        const profiles = path.join(dir, "Vault", "Profiles");
        const sessions = path.join(profiles, (yield* fs.readDirectory(profiles))[0]!, "Sessions");
        const note = path.join(sessions, (yield* fs.readDirectory(sessions))[0]!);
        const text = yield* fs.readFileString(note);
        assert.strictEqual(text.split("hello").length, 2);
        assert.include(text, "sensitive message omitted");
        assert.notMatch(text, /private|abc123|partial|tool output/);
        yield* fs.writeFileString(note, "my own edits");
        yield* sql`UPDATE vault_outbox SET next_try=0 WHERE source_id='b'`;
        yield* flush(dir);
        assert.strictEqual(yield* fs.readFileString(note), "my own edits");
        assert.strictEqual((yield* sql`SELECT 1 FROM vault_outbox WHERE next_try>0`).length, 1);
      }).pipe(Effect.provide(db()));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("creates opted-in project folders and preserves edited task notes across replay", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "ocev-project-notes-" });
    yield* Effect.gen(function* () {
      yield* runMigrations();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO workspace_profiles(id,name,position,settings_json)
        VALUES ('off','Off',1,'{}')`;
      yield* sql`UPDATE workspace_profiles SET settings_json='{"obsidianEnabled":true}' WHERE id='default'`;
      yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
        VALUES ('p','../이드봇','/work','[]','1','1'),('q','이드봇','/other','[]','1','1')`;
      yield* sql`UPDATE profile_projects SET profile_id='off' WHERE project_id='q'`;
      yield* flush(dir);
      const profiles = path.join(dir, "Vault", "Profiles");
      const ids = yield* fs.readDirectory(profiles);
      assert.lengthOf(ids, 1);
      const projects = path.join(profiles, ids[0]!, "Projects");
      const names = yield* fs.readDirectory(projects);
      assert.lengthOf(names, 1);
      assert.match(names[0]!, /^이드봇 - [0-9a-f]+$/u);
      const project = path.join(projects, names[0]!);
      assert.deepEqual(yield* fs.readDirectory(project), []);
      yield* sql`UPDATE projection_projects SET title='Renamed' WHERE project_id='p'`;
      yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
        VALUES ('t','p','T','codex','default','default','1','1','{}')`;
      const add = (id: string, text: string, role = "assistant") =>
        sql`INSERT INTO orchestration_v2_projection_messages
          (message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
          VALUES (${id},'t',${role},0,'1','1',json_object('text',${text}))`;
      const fix = "완료했습니다.\n\nObsidian · 수정\n빈 응답을 재시도하도록 수정했다.";
      yield* add("a", fix);
      yield* add("b", "Obsidian · 개발\n메일 수신자를 person@example.com으로 변경했다.");
      yield* add("c", "Obsidian · 설계\n토큰=private-value");
      yield* add("d", "Obsidian · ../outside\nunsafe path");
      yield* add("e", "Obsidian · 기타\n사용자의 예시", "user");
      yield* sql`UPDATE workspace_profiles SET settings_json='{}' WHERE id='default'`;
      yield* flush(dir);
      assert.deepEqual(yield* fs.readDirectory(project), []);
      yield* sql`UPDATE workspace_profiles SET settings_json='{"obsidianEnabled":true}' WHERE id='default'`;
      yield* flush(dir);
      assert.deepEqual((yield* fs.readDirectory(project)).toSorted(), ["개발", "수정"]);
      const dev = path.join(project, "개발");
      const text = yield* fs.readFileString(path.join(dev, (yield* fs.readDirectory(dev))[0]!));
      assert.include(text, "[email]");
      assert.notInclude(text, "person@");
      const fixes = path.join(project, "수정");
      const [file] = yield* fs.readDirectory(fixes);
      const note = path.join(fixes, file!);
      assert.include(yield* fs.readFileString(note), "빈 응답");
      yield* fs.writeFileString(note, "사용자 편집");
      yield* add("f", fix);
      yield* sql`UPDATE vault_project_notes SET next_try=0`;
      yield* flush(dir);
      assert.deepEqual(yield* fs.readDirectory(fixes), [file]);
      assert.strictEqual(yield* fs.readFileString(note), "사용자 편집");
      assert.deepEqual(yield* fs.readDirectory(projects), names);
      const outside = yield* fs.makeTempDirectoryScoped({ prefix: "ocev-outside-" });
      yield* fs.symlink(outside, path.join(project, "조사"));
      yield* add("g", "Obsidian · 조사\n캐시 누락 원인을 확인했다.");
      yield* flush(dir);
      assert.deepEqual(yield* fs.readDirectory(outside), []);
      assert.lengthOf(yield* sql`SELECT 1 FROM vault_project_notes WHERE next_try>0`, 1);
      const sessions = path.join(profiles, ids[0]!, "Sessions");
      const log = yield* fs.readFileString(
        path.join(sessions, (yield* fs.readDirectory(sessions))[0]!),
      );
      assert.include(log, "sensitive message omitted");
      assert.notInclude(log, "private-value");
      yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
        VALUES ('s','No project','/scratch','[]','1','1')`;
      yield* sql`UPDATE orchestration_v2_projection_threads SET project_id='s' WHERE thread_id='t'`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('u','t','r','user',0,'2','2','{"text":"Renamed 프로젝트 개발해줘"}'),
        ('v','t','r','assistant',0,'3','3',json_object('text',${"Obsidian · 운영\n배포 확인을 마쳤다."}))`;
      yield* flush(dir);
      assert.lengthOf(yield* fs.readDirectory(path.join(project, "운영")), 1);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: path.join(dir, "state.sqlite") })));
  }).pipe(Effect.provide(NodeServices.layer)),
);
