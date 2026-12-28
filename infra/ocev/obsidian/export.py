#!/usr/bin/env python3
"""Copy OCEV's Obsidian notes to a folder the vault owner may read, with an index of titles."""
import hashlib, json, os, re, shutil, sqlite3
from pathlib import Path

STATE = Path(os.environ.get("OCEV_STATE", Path.home() / ".ocev/userdata"))
OUT = Path(os.environ.get("OCEV_EXPORT", Path.home() / "obsidian-export"))
# The same rule as OCEV's note writer: a title must not reveal what the note leaves out.
SENSITIVE = re.compile(
    r"-----BEGIN [^-]*PRIVATE KEY-----|\b(?:bearer|authorization|cookie|password|passwd|api[_-]?key|token|secret)\b"
    r"|비밀번호|토큰|인증키|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{8,}|[A-Za-z0-9_-]{40,}", re.I)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def replace(path, write):
    tmp = path.with_name("." + path.name + ".tmp")
    write(tmp)
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def main():
    if not (STATE / "Vault/Profiles").is_dir():
        return
    db = sqlite3.connect(f"file:{STATE / 'statev2.sqlite'}?mode=ro", uri=True, timeout=20)
    # Deleting a thread replaces its title. Leaving it out keeps the note as it was.
    rows = db.execute(
        "SELECT w.thread_id, w.profile_id, p.name, t.title"
        " FROM workspace_profile_threads w JOIN workspace_profiles p ON p.id = w.profile_id"
        " JOIN orchestration_v2_projection_threads t ON t.thread_id = w.thread_id"
        " WHERE t.deleted_at IS NULL").fetchall()
    db.close()
    index = {}
    for thread, profile, name, title in rows:
        key = digest(thread)
        source = STATE / "Vault/Profiles" / digest(profile) / "Sessions" / (key + ".md")
        if not source.is_file() or source.is_symlink():
            continue
        title = title or ""
        if SENSITIVE.search(title):
            title = "제목 숨김"
        title = re.sub(r"https?://\S+|\S+@\S+\.\S+|\+?\d[\d ().-]{8,}\d", "(가림)", title)
        index[key] = {"profile": name, "title": title}
        target, stat = OUT / (key + ".md"), source.stat()
        if target.exists() and (target.stat().st_mtime_ns, target.stat().st_size) == (stat.st_mtime_ns, stat.st_size):
            continue
        replace(target, lambda tmp: shutil.copy2(source, tmp))
    text = json.dumps(index, ensure_ascii=False, sort_keys=True)
    target = OUT / "index.json"
    if not target.exists() or target.read_text(encoding="utf-8") != text:
        replace(target, lambda tmp: tmp.write_text(text, encoding="utf-8"))


main()
