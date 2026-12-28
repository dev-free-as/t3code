# OCEV on ai-server (VM 104)

These files stage a private fork. No installer runs automatically. Obtain operator
approval before any SSH, upload, service, account, network or database change.
Use the bundled T3 server and its authentication and SQLite storage. Keep the
fork separate from an upstream installation and its updater.

## Build away from the VM

Use a clean Ubuntu or Debian builder with the reviewed fork changes, the Node and
pnpm versions pinned in the root manifest, Vite+, Rust, native build tools,
`patchelf`, `libatomic1` and the guest's architecture and compatible glibc. The
archive step reads package metadata through `dpkg-query`, so other distributions
fail. Follow the Linux CLI job in
`.github/workflows/release-desktop.yml`. From the repository root in Bash,
after installing workspace dependencies with the frozen lockfile, run

```bash
set -euo pipefail
case "$(uname -m)" in
  x86_64) arch=x64 ;;
  aarch64) arch=arm64 ;;
  *) exit 1 ;;
esac
test "$(uname -s)" = Linux
vp run --filter t3 build
test -s apps/server/dist/client/index.html
node apps/server/scripts/cli.ts build-exe
cargo build --locked --release --manifest-path native/resource-monitor/Cargo.toml
stage="$(mktemp -d)"
mkdir -p "$stage/monitor/linux-$arch"
cp native/resource-monitor/target/release/t3-resource-monitor "$stage/monitor/linux-$arch/"
node scripts/build-cli-archive.ts --platform linux --arch "$arch" \
  --version "$(node -p "require('./apps/server/package.json').version")" \
  --resource-monitor-dir "$stage/monitor" --output-dir "$stage/out"
(cd "$stage/out" && sha256sum *.tar.gz)
```

Record the source revision, reviewed changes, digest and size. Verify the
digest independently on the destination before extraction. Inspect the archive
and smoke-test the extracted `t3 --version` and `t3 serve --help` on the builder.
Keep Windows native modules, local data directories and provider credentials
out of the artifact.

## Preflight and controlled start

1. Confirm VM identity and guest architecture, actual free space, available RAM,
   Git, provider CLIs, user systemd and lingering. Use a dedicated unprivileged
   account with no sudo, Docker socket or access to unrelated project trees.
   Stage the verified archive in a new versioned directory. Keep the previous
   release intact. Avoid running concurrent builds on this guest.
2. Quiesce work and stop the previous service before a migration. Measure the
   whole private state directory, including sidecars, settings, secrets and
   attachments. Preserve projects and vaults separately. Run the read-only
   check as the service user with Python 3.10 or later, substituting the real
   extracted directory and backup size in bytes. Use zero only for a new home.

   ```bash
   python3 infra/ocev/preflight.py "$release" --backup-bytes "$backup_bytes"
   ```

   Run after staging. This local policy reserves at least 1 GiB available RAM
   and the greater of 3 GiB or 10% of the state filesystem after backup.
   Check separate filesystems independently. Leave additional room for worktrees,
   SQLite growth and temporary files. A passing result checks prerequisites only.

3. Take and verify a private offline backup before first startup. Rehearse
   restoration and migration on a copy. Compare profile, project, thread and
   message counts, and run SQLite integrity and foreign key checks.
4. Point `~/.local/opt/ocev/current` at the reviewed release. Use a private
   `~/.ocev` directory (0700). Review `infra/ocev/service.env.example` and
   install as `~/.ocev/service.env` (0600) without overwriting existing values.
   Start with one concurrent turn. An agent and one of its child threads can still
   run together, so watch memory with both active. Use the existing Secret Store for credentials.
   Install `infra/ocev/ocev.service` under `~/.config/systemd/user/` and verify
   it with `systemd-analyze --user verify`. Use one service manager only.
5. After approval, reload the user manager and start `ocev.service`. Check
   service status and loopback web access before enabling startup. Keep 3773
   private. Require WireGuard and an HTTPS proxy restricted to the VPN,
   WebSocket upgrades, matching origin and T3 pairing. Check proxy logs exclude
   tokens. Verify no public listener or unintended relay. Test unauthorized
   access, pairing, reconnect and queued work from two devices. Enable startup
   only after verifying restart behavior and resource use.

## Send conversations to an Obsidian vault

OCEV writes notes for profiles with Obsidian turned on to its own private folder.
Use the scripts in `infra/ocev/obsidian` when your vault belongs to another account
on the same machine. New conversations then appear in the vault within two minutes
as `OCEV/<profile>/<date> <title>.md`.

Notes you edit, move or delete in the vault are never overwritten. A later message
in that conversation adds a new note instead. Deleting a conversation in OCEV
keeps its note.

1. As the service account, close its home to everyone else, then let the vault owner
   read only the export folder. The `setfacl` command comes from the `acl` package.

   ```bash
   chmod o-rwx ~ ~/.[!.]*/
   mkdir -m 700 ~/obsidian-export
   setfacl -m "u:$vault_owner:--x" ~
   setfacl -m "u:$vault_owner:r-x" ~/obsidian-export
   ```

2. Copy `export.py` to `~/.local/lib/ocev-obsidian/` in the service account and
   `sync.py` to the same folder in the vault owner's account. The defaults are
   `/home/ocev/obsidian-export` and `~/ObsidianVault`. Set `OCEV_EXPORT` or
   `OCEV_VAULT` in the unit to change them.
3. Install the matching `.service` and `.timer` files under
   `~/.config/systemd/user/` in each account, reload the user manager and run
   `systemctl --user enable --now` on the timer. Both accounts need lingering.

To stop, disable `ocev-obsidian-sync.timer` in the vault owner's account.
Existing notes stay.

## Rollback

Stop the unit, preserve failed state and diagnostics privately, switch the
release link back, and restore the verified matching data snapshot into an
empty location. Never start an older binary on a newer schema. Recheck data,
permissions and pairings. Reconcile interrupted tasks before resuming them.
Review any external side effects separately.
