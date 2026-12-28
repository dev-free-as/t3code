#!/usr/bin/env python3
"""Turn exported OCEV notes into titled notes in the Obsidian vault.

The export folder is written by another account, so everything read from it is treated as untrusted.
Notes edited, moved or deleted in the vault are never overwritten.
"""
import datetime, hashlib, json, os, re, stat, sys
from pathlib import Path

SOURCE = Path(os.environ.get("OCEV_EXPORT", "/home/ocev/obsidian-export"))
VAULT = Path(os.environ.get("OCEV_VAULT", Path.home() / "ObsidianVault"))
STATE = Path(os.environ.get("OCEV_SYNC_STATE", Path.home() / ".local/state/ocev-obsidian-sync/state.json"))
KST = datetime.timezone(datetime.timedelta(hours=9))
BLOCK = re.compile(r"\n## (\S+) · ([a-z]+)\n\n(?:((?:    [^\n]*\n)+|\[sensitive message omitted\]\n)\n)?<!-- ocev:[a-f0-9]{64} -->\n")
ENDED = {"failed": "실패", "interrupted": "중단됨", "cancelled": "취소됨"}


def read(path, limit=20 << 20):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
            raise ValueError(f"refused {path.name}")
        return file.read(limit).decode("utf-8", "replace"), [info.st_mtime_ns, info.st_size]


def clean(value, size):
    value = re.sub(r'[\\/:*?"<>|#^\[\]\x00-\x1f\x7f`%]', " ", str(value))
    value = re.sub(r"\s+", " ", value).strip(" .")[:size].strip(" .")
    while len(value.encode()) > 180:
        value = value[:-1]
    return value


def inline(line):
    parts = re.split(r"(`[^`\n]*`)", line)
    for i in range(0, len(parts), 2):
        part = parts[i].replace("<", "&lt;").replace("![", "!\\[").replace("[[", "[\\[")
        parts[i] = re.sub(r"(?<![\w&\\])#(?=[^\s#])", r"\\#", part)
    return "".join(parts)


def markdown(text):
    """Keep formatting and code, but no embeds, wikilinks, tags, HTML or plugin blocks."""
    out, fence = [], None
    for line in text.split("\n"):
        mark = re.match(r"\s*(`{3,}|~{3,})\s*(.*)$", line)
        if fence:
            out.append(line)
            if mark and mark[1][0] == fence[0] and len(mark[1]) >= len(fence) and not mark[2].strip():
                fence = None
        elif mark:
            fence = mark[1]
            safe = re.fullmatch(r"(?:bash|sh|powershell|python|py|ts|tsx|js|jsx|json|yaml|toml|sql|css|diff|rust|go|java|c|cpp|cs|kotlin|swift|text|markdown|md)?", mark[2].strip(), re.I)
            out.append(line if safe else fence + "text")
        elif re.fullmatch(r"\s*(-{3,}|={3,})\s*", line):
            out.append("\\" + line.strip())
        else:
            out.append(inline(line))
    return "\n".join(out + ([fence] if fence else []))


def when(stamp):
    try:
        return datetime.datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone(KST)
    except ValueError:
        return None


def render(raw, title, profile):
    body, start, last = [], None, None
    for stamp, kind, text in BLOCK.findall(raw):
        time = when(stamp)
        start = start or time
        at = time.strftime(" · %m-%d %H:%M") if time else ""
        if kind in ("user", "assistant"):
            omitted = text.startswith("[")  # Message text is always indented; OCEV's own marker is not.
            text = "\n".join(line[4:] for line in text.split("\n")).strip("\n")
            if not omitted and (not text.strip() or (kind, text) == last):
                continue
            last = (kind, text)
            shown = "(민감할 수 있는 내용 생략)" if omitted else markdown(text)
            body.append(f"\n### {'사용자' if kind == 'user' else 'AI'}{at}\n\n{shown}\n")
        elif kind in ENDED:
            body.append(f"\n> 작업 {ENDED[kind]}{at}\n")
    if not body:
        return None, None
    tag = re.sub(r"[^\w-]", "-", profile)
    head = {"title": title, "profile": profile, "date": start.strftime("%Y-%m-%dT%H:%M:%S") if start else ""}
    front = "".join(f"{key}: {json.dumps(value, ensure_ascii=False)}\n" for key, value in head.items())
    return f"---\n{front}tags: [ocev, ocev/{tag}]\n---\n\n# {inline(title)}\n{''.join(body)}", start


def digest(data):
    return hashlib.sha256(data).hexdigest()


def current(path):
    try:
        return digest(path.read_bytes()) if path.is_file() and not path.is_symlink() else None
    except OSError:
        return None


def save(state):
    STATE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, STATE)


def sync(key, item, state):
    raw, sig = read(SOURCE / (key + ".md"))
    profile = clean(item.get("profile", ""), 60) or "프로필"
    title = clean(item.get("title", ""), 80) or "제목 없음"
    entry, meta = state.get(key), [profile, title]
    if entry and entry["sig"] == sig and entry["meta"] == meta:
        return
    old = VAULT / entry["path"] if entry else None
    owned = old is not None and current(old) == entry["sha"]
    if entry and not owned and entry["sig"] == sig:
        entry["meta"] = meta  # Only the title changed, and the person has taken this note over.
        return save(state)
    text, start = render(raw, title, profile)
    if text is None:
        return
    folder = VAULT / "OCEV" / profile
    folder.mkdir(parents=True, exist_ok=True)
    if folder.is_symlink() or folder.parent.is_symlink():
        raise ValueError("vault folder is a link")
    stem = (start.strftime("%Y-%m-%d ") if start else "") + title
    data = text.encode()
    if owned and old.parent == folder and re.fullmatch(re.escape(stem) + r"(?: \(\d+\))?", old.stem):
        target = old
    else:
        taken = {name.lower() for name in os.listdir(folder)}
        number, target = 1, folder / (stem + ".md")
        while target.name.lower() in taken:
            number += 1
            target = folder / f"{stem} ({number}).md"
    tmp = folder / f".{key[:16]}.tmp"
    tmp.write_bytes(data)
    os.replace(tmp, target)
    state[key] = {"path": str(target.relative_to(VAULT)), "sha": digest(data), "sig": sig, "meta": meta}
    save(state)
    if owned and old != target:
        old.unlink()


def main():
    if not VAULT.is_dir():
        sys.exit("vault is missing")
    try:
        index = json.loads(read(SOURCE / "index.json")[0])
    except FileNotFoundError:
        return
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}
    failed = 0
    for key, item in sorted(index.items())[:20000]:
        try:
            if re.fullmatch(r"[a-f0-9]{64}", key) and isinstance(item, dict):
                sync(key, item, state)
        except (OSError, ValueError) as error:
            failed += 1
            print(f"skipped {key[:12]}: {type(error).__name__}", file=sys.stderr)
    sys.exit(bool(failed))


main()
