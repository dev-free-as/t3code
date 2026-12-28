import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN workspace_profile_id TEXT REFERENCES workspace_profiles(id) ON DELETE RESTRICT`;
  yield* sql`UPDATE scheduled_tasks SET workspace_profile_id=(
    SELECT profile_id FROM profile_projects WHERE project_id=scheduled_tasks.project_id)`;
  for (const operation of ["INSERT", "UPDATE OF project_id"] as const) {
    yield* sql.unsafe(`
      CREATE TRIGGER scheduled_profile_${operation === "INSERT" ? "bind" : "move"}
      AFTER ${operation} ON scheduled_tasks
      ${operation === "INSERT" ? "" : "WHEN OLD.project_id IS NOT NEW.project_id"}
      BEGIN
        UPDATE scheduled_tasks SET workspace_profile_id=(
          SELECT profile_id FROM profile_projects WHERE project_id=NEW.project_id)
        WHERE task_id=NEW.task_id;
      END
    `);
  }
  // Keep the original binding across projection rebuilds and later changes to project defaults.
  yield* sql`CREATE TABLE thread_profiles (
    thread_id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES workspace_profiles(id) ON DELETE RESTRICT
  )`;
  yield* sql`INSERT INTO thread_profiles SELECT thread_id,profile_id FROM workspace_profile_threads`;
  yield* sql`CREATE INDEX thread_profiles_by_profile ON thread_profiles(profile_id)`;
  yield* sql`DROP VIEW workspace_profile_threads`;
  yield* sql`CREATE VIEW workspace_profile_threads AS
    SELECT t.thread_id,t.project_id,p.profile_id FROM orchestration_v2_projection_threads t
    JOIN thread_profiles p USING(thread_id)`;
  yield* sql`CREATE TRIGGER bind_thread_profile AFTER INSERT ON orchestration_v2_projection_threads
    WHEN NOT EXISTS (SELECT 1 FROM thread_profiles WHERE thread_id=NEW.thread_id)
    BEGIN
      INSERT INTO thread_profiles(thread_id,profile_id)
      SELECT NEW.thread_id,coalesce(
        json_extract(NEW.payload_json,'$.workspaceProfileId'),
        CASE WHEN json_extract(NEW.payload_json,'$.lineage.relationshipToParent')='subagent'
          THEN (SELECT profile_id FROM thread_profiles WHERE thread_id=json_extract(NEW.payload_json,'$.lineage.parentThreadId')) END,
        b.profile_id)
      FROM profile_projects b WHERE b.project_id=NEW.project_id;
      SELECT RAISE(ABORT,'Unknown or archived profile') WHERE
        json_extract(NEW.payload_json,'$.workspaceProfileId') IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM thread_profiles t JOIN workspace_profiles p ON p.id=t.profile_id
          WHERE t.thread_id=NEW.thread_id AND p.archived=0);
      INSERT INTO vault_projects(profile_id,project_id,title)
        SELECT t.profile_id,j.project_id,j.title FROM thread_profiles t JOIN projection_projects j
        ON j.project_id=NEW.project_id WHERE t.thread_id=NEW.thread_id ON CONFLICT DO NOTHING;
    END`;
  yield* sql`DROP TRIGGER prevent_cross_profile_thread_move`;
  yield* sql`CREATE TRIGGER prevent_cross_profile_thread_move
    BEFORE UPDATE OF project_id ON orchestration_v2_projection_threads
    WHEN OLD.project_id <> NEW.project_id AND NOT EXISTS (
      SELECT 1 FROM thread_profiles a JOIN profile_projects b USING(profile_id)
      WHERE a.thread_id=OLD.thread_id AND b.project_id=NEW.project_id
    ) BEGIN SELECT RAISE(ABORT, 'Threads cannot move between profiles.'); END`;
});
