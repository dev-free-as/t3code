import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).parent
OMITTED = "[sensitive message omitted]"


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


@unittest.skipIf(os.name == "nt", "the sync runs on Linux")
class SyncTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.state, self.export, self.vault = (self.root / name for name in ("state", "export", "vault"))
        for folder in (self.state, self.export, self.vault):
            folder.mkdir()
        self.env = {
            **os.environ,
            "OCEV_STATE": str(self.state),
            "OCEV_EXPORT": str(self.export),
            "OCEV_VAULT": str(self.vault),
            "OCEV_SYNC_STATE": str(self.root / "sync/state.json"),
        }
        self.db = sqlite3.connect(self.state / "statev2.sqlite")
        self.addCleanup(self.db.close)
        self.db.executescript(
            "CREATE TABLE workspace_profiles(id, name);"
            "CREATE TABLE orchestration_v2_projection_threads(thread_id, title, deleted_at);"
            "CREATE TABLE workspace_profile_threads(thread_id, profile_id);"
            "INSERT INTO workspace_profiles VALUES('p1', 'Work'), ('p2', '../../evil');")
        self.count = 0

    def thread(self, thread, title, profile="p1"):
        self.db.execute("INSERT INTO orchestration_v2_projection_threads VALUES(?, ?, NULL)", (thread, title))
        self.db.execute("INSERT INTO workspace_profile_threads VALUES(?, ?)", (thread, profile))
        self.db.commit()

    def rename(self, thread, title, deleted=None):
        self.db.execute("UPDATE orchestration_v2_projection_threads SET title=?, deleted_at=? WHERE thread_id=?",
                        (title, deleted, thread))
        self.db.commit()

    def say(self, thread, *events, profile="p1"):
        """Append blocks the way apps/server/src/vault/VaultWriter.ts does."""
        folder = self.state / "Vault/Profiles" / digest(profile) / "Sessions"
        folder.mkdir(parents=True, exist_ok=True)
        with open(folder / (digest(thread) + ".md"), "a", encoding="utf-8") as file:
            for kind, text in events:
                self.count += 1
                if text is not None and text != OMITTED:
                    text = "\n".join("    " + line for line in text.split("\n"))
                file.write(f"\n## 2026-12-28T15:{self.count:02d}:00.000Z · {kind}\n\n"
                           + ("" if text is None else text + "\n\n") + f"<!-- ocev:{digest(str(self.count))} -->\n")

    def sync(self, code=0):
        subprocess.run([sys.executable, HERE / "export.py"], env=self.env, check=True)
        self.assertEqual(subprocess.run([sys.executable, HERE / "sync.py"], env=self.env, capture_output=True).returncode, code)
        return {str(p.relative_to(self.vault)): p.read_text(encoding="utf-8") for p in self.vault.rglob("*") if p.is_file()}

    def test_project_notes(self):
        self.db.executescript("""
            ALTER TABLE workspace_profiles ADD COLUMN settings_json DEFAULT '{"obsidianEnabled":true}';
            ALTER TABLE workspace_profiles ADD COLUMN archived DEFAULT 0;
            CREATE TABLE vault_projects(profile_id,project_id);
            CREATE TABLE profile_projects(profile_id,project_id);
            CREATE TABLE projection_projects(project_id,deleted_at);
            INSERT INTO vault_projects VALUES('p1','bot');
            INSERT INTO profile_projects VALUES('p1','bot');
            INSERT INTO projection_projects VALUES('bot',NULL);
        """)
        folder = self.state / "Vault/Profiles" / digest("p1") / "Projects" / ("이드봇 - " + digest("bot")[:20]) / "수정"
        folder.mkdir(parents=True)
        (folder / "note.md").write_text("# 수정 · 2026-12-28T13:00:00Z\n\n    오류 해결\n")
        (folder / "link.md").symlink_to(folder / "note.md")
        files = self.sync()
        self.assertEqual(len(files), 1)
        path = next(iter(files))
        self.assertIn("이드봇", path)
        self.assertIn("수정", path)
        self.assertIn("오류 해결", files[path])
        (self.vault / path).write_text("edited")
        self.assertEqual(self.sync()[path], "edited")

    def test_follows_a_conversation(self):
        self.assertEqual(self.sync(), {})
        self.thread("t1", "Login: fix/check?")
        self.say("t1", ("running", None), ("user", "[[Private]] ![x](y) <b>hi</b> #tag\n```dataviewjs\nrun()\n```"))
        [(path, text)] = self.sync().items()
        self.assertEqual(path, "OCEV/Work/2026-12-29 Login fix check.md")
        for active in ("[[", "![", "<b>", " #tag", "dataview"):
            self.assertNotIn(active, text)
        self.say("t1", ("user", OMITTED), ("failed", None))
        text = self.sync()[path]
        self.assertIn("생략", text)
        self.assertIn("실패", text)
        self.rename("t1", "Renamed")
        notes = self.sync()
        self.assertEqual(list(notes), ["OCEV/Work/2026-12-29 Renamed.md"])
        self.rename("t1", "Deleted thread", "now")
        self.assertEqual(self.sync(), notes)

    def test_keeps_changes_made_in_the_vault(self):
        self.thread("t1", "Plan")
        self.say("t1", ("user", "one"))
        [path] = self.sync()
        (self.vault / path).write_text("mine")
        self.assertEqual(self.sync(), {path: "mine"})
        self.say("t1", ("user", "two"))
        notes = self.sync()
        beside = "OCEV/Work/2026-12-29 Plan (2).md"
        self.assertEqual(notes[path], "mine")
        self.assertIn("two", notes[beside])
        (self.vault / beside).unlink()
        self.assertEqual(self.sync(), {path: "mine"})

    def test_does_not_trust_the_export(self):
        self.thread("t1", "../../../etc/x", "p2")
        self.say("t1", ("user", "hi"), profile="p2")
        self.thread("t2", "API token abcd")
        self.say("t2", ("user", "hi"))
        notes = self.sync()
        self.assertEqual(sorted(notes), ["OCEV/Work/2026-12-29 제목 숨김.md", "OCEV/evil/2026-12-29 etc x.md"])
        (self.root / "private").write_text("SECRET")
        copy = self.export / (digest("t2") + ".md")
        copy.unlink()
        copy.symlink_to(self.root / "private")
        index = json.loads((self.export / "index.json").read_text(encoding="utf-8"))
        self.assertIn(digest("t2"), index)
        self.assertEqual(subprocess.run([sys.executable, HERE / "sync.py"], env=self.env, capture_output=True).returncode, 1)
        self.assertFalse(any("SECRET" in p.read_text(encoding="utf-8") for p in self.vault.rglob("*.md")))


if __name__ == "__main__":
    unittest.main()
