# Environment authentication

[The environment](../../SECURITY.md) owns authorization. Neither a [relay](06_t3-connect.md)
login nor a socket handshake authorizes an RPC. Check each method in
[RpcAuthorization](../../apps/server/src/auth/RpcAuthorization.ts).

## OCEV workspace profiles

Migration 190 associates existing projects with the default profile. The host
resolves a thread's profile through its project, independently of the client
selector. Only empty projects can be rebound. The profile list requires settings
write access and changes require environment maintenance access.

The web MCP dialog sends per-name changes with the registration. A new server
defaults to the selected profile. Registration without a scope starts disabled.
The first scoped write preserves existing environment and project servers as
global. Registrations with the same name share one policy across projects.
Registry and scope changes through settings require both `providers:manage` and
`access:write`. The equivalent host settings entry looks like
`"mcpProfileScopes": {"github": ["default"], "docs": "global", "infra": "disabled"}`.
Use stable profile IDs. Omitting the entire map retains legacy behavior. With a
map, unlisted servers are denied and profile-specific entries require a resolved
thread. Removing a grant does not undo calls already in flight. Do not assume
that provider-native tools, delegated processes, or terminal commands are confined.

### Memory and conversation notes

In Settings, edit a profile to enable memory or Markdown notes. Both options
start off. A memory request uses a thread in the profile. The server resolves
the project and profile from its projection. Memory administration requires
environment maintenance permission. A person with that permission can switch
profiles, so give separate environments to mutually untrusted users.

Use the profile memory editor to search, add, edit and remove entries. An
eligible user turn can explicitly request capture with `Remember: ...` or
`기억해줘: ...`. Only put information suitable for future model requests here.
The budget is a conservative estimate. Removing an entry does not remove the
original message or copies already delivered to a provider.

The server writes generated session logs below
`<stateDir>/Vault/Profiles/<profile hash>/Sessions/<thread hash>.md`.
Open or sync the Vault folder separately. Use a trusted local filesystem,
keep the server as its sole writer and put personal notes in separate files.
Only newly projected user and finished assistant messages and selected run
status transitions are recorded. Filtering of common credentials and personal
data is best effort. Review the vault before sharing it.

The same SQLite transaction records pending references. The writer retries
failed appends with backoff. Check `vault_outbox` for rows with `next_try >= 0`
and `attempts > 0`. If the generated header or final receipt was edited,
preserve the edited note separately and restore the generated file from a
known good copy. Disabling notes pauses pending writes. It leaves existing
notes in place. A SQLite backup does not include the vault.

## Scoped sessions and delegation

- Exchange can only narrow grants. Ignore retired scopes, reject empty results before consuming
  a link and never expand stored grants on upgrade. Preserve legacy scopes alongside exact permissions.
- Issuing credentials requires `access:write` **and every delegated scope**, including guest reads.
  Revocation and Connect device approval need only `access:write`. Execution scopes already confer
  OS-user authority. Return raw credentials only on creation.
- Device keys group listings across environments but prove nothing about another host.
  Revoke only on confirmed hosts, covering all sessions bound to that key there.
- Invalid DPoP proofs never fall back to bearer. Keep RPC tickets proof-bound. Never put
  long-lived credentials in URLs. Only send upgrade headers on verified direct routes when
  pending connections can be cancelled on network change. Start ticket fallback concurrently
  until [headers have worked at that address](../../packages/client-runtime/src/connection/headerAddressStore.ts).
  A later ticket request must check a plain HTTP address again first. Only the connect that made
  a check may rely on it, [before the check expires](../../packages/client-runtime/src/connection/driver.ts)
  (`ATTEMPT_CHECK_TTL_MS`) and on the same network.
  Plain pairings renew in place. CLI and Connect sessions cannot self-renew.
- Saving or using a secret reference requires `providers:manage` in addition to the method grant.
  Hide the picker without it. Plain typed answers need only the method grant.
- Saving project scripts requires both `settings:write` and
  `orchestration:operate` on every path. Keep gate scripts out of MCP scheduling.

## Non-standard principals

- [Guest shares](../../apps/server/src/guest/GuestShareService.ts) never authorize sessions, RPC,
  sockets or MCP. Require the active share and a hostname still served by Connect.
  Closing, replacing or archiving invalidates every token.
- [Outside MCP](../../apps/server/src/auth/McpOAuth.ts) uses PKCE and stateless registration.
  Reject this audience outside `/mcp` except dedicated [peer routes](05_remote.md#peer-links).
  Declare [tool access](../../apps/server/src/mcp/McpToolAccess.ts) and enforce thread-only access
  in handlers. Workflows choose their own modes, so mutations and webhook paths require the
  highest mode allowed here. Narrower callers may read runs.
- Local MCP credentials belong to one current provider session. Worktrees share discovery files.
  Never write credentials, arguments or environment settings there.
- [Layout commands](../../apps/server/src/workspace/TaskFolders.ts) require human approval of
  exact text per project via a `terminal:operate` client. Recheck caller, policy, file and approval
  after waiting. Never run cleanup for a refused creation. Below Full access, agents get neither
  layout nor setup scripts. Missing threads and modes above the administrative ceiling fail closed.
- Below Full access keep Git hooks disabled throughout PR creation except for a human-approved
  push. Cover configured and file hooks, including known shim inputs. Recheck the digest immediately
  before push. Ask again on changes and fail on unreadable inputs. Isolate approved launchers outside
  checkouts and verify executability where supported. Approval covers named inputs only.
- [Elicitation](../../apps/server/src/mcp/McpClientInput.ts) can restart a sessionless tool.
  Consume the reply before side effects. Decline or cancellation always stops the push.
  Where the app asks the person, require their recorded one-use answer for that exact request
  and state. Never accept an adapter's substitute. Without elicitation keep hooks off.

### Desktop frontend selection

Only the [native picker](../../apps/desktop/src/window/DesktopFrontendPicker.ts) may grant bridge access
to a new source. Pin a canonical folder or origin plus worktree key. A port can change hands.
[Verify fresh proofs](../../apps/desktop/src/electron/FrontendServer.ts) for connections and assets.
Keep signing keys outside the served tree. The renderer may restore the bundled frontend.

### Reusable dev credential

The [dev token](../operations/00_development.md#reusable-dev-credential) grants admin access on
web dev servers only. Keep signing and revocation independent per host. Never fall back to it
after another credential fails.

## The environment is the filesystem boundary

`filesystem:read` covers the OS user's readable files. [Writes](../../apps/server/src/workspace/WorkspaceFileSystem.ts)
must stay under the workspace root after resolving symlinks.

[Signed assets](../../apps/server/src/assets/AssetAccess.ts) remain valid until expiry after revocation.
Recheck canonical file identity on serve. Only workspace HTML may load additional files beneath
its folder. Exclude hidden paths and links escaping the folder.
