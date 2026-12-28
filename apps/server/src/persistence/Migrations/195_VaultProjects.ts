import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Keep the original title so renaming a project does not split its notes.
  yield* sql`CREATE TABLE vault_projects (
    profile_id TEXT NOT NULL, project_id TEXT NOT NULL, title TEXT NOT NULL,
    next_try INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(profile_id,project_id)
  )`;
  yield* sql`CREATE INDEX vault_project_ready ON vault_projects(next_try) WHERE next_try>=0`;
  yield* sql`INSERT INTO vault_projects(profile_id,project_id,title)
    SELECT b.profile_id,b.project_id,j.title FROM profile_projects b
    JOIN projection_projects j ON j.project_id=b.project_id`;
  for (const operation of ["INSERT", "UPDATE OF profile_id"]) {
    yield* sql.unsafe(`
      CREATE TRIGGER vault_project_${operation.startsWith("UPDATE") ? "rebind" : "bind"}
      AFTER ${operation} ON profile_projects BEGIN
        INSERT INTO vault_projects(profile_id,project_id,title)
        SELECT NEW.profile_id,NEW.project_id,title FROM projection_projects WHERE project_id=NEW.project_id
        ON CONFLICT DO NOTHING;
      END
    `);
  }
  yield* sql`CREATE TABLE vault_project_notes (
    sequence INTEGER PRIMARY KEY REFERENCES vault_outbox(sequence),
    project_id TEXT NOT NULL, next_try INTEGER NOT NULL DEFAULT 0
  )`;
  yield* sql`CREATE INDEX vault_note_ready ON vault_project_notes(next_try) WHERE next_try>=0`;
  yield* sql`CREATE TRIGGER vault_note_queue AFTER INSERT ON vault_outbox
    WHEN NEW.kind='assistant' BEGIN
      INSERT INTO vault_project_notes(sequence,project_id)
      SELECT NEW.sequence,w.project_id FROM workspace_profile_threads w
      JOIN orchestration_v2_projection_messages m ON m.thread_id=w.thread_id AND m.message_id=NEW.source_id
      WHERE w.thread_id=NEW.thread_id AND w.profile_id=NEW.profile_id
        AND instr(json_extract(m.payload_json,'$.text'), 'Obsidian · ')>0;
    END`;
});
