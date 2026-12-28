import type { ProfileMutation, WorkspaceProfile } from "@t3tools/contracts/profiles";
import { type M, mSource, msg } from "gt-i18n";

const PRESETS = [40_000, 80_000, 120_000, 200_000, 400_000];
// Below this, the system prompt and tools alone would compact after every reply.
const MIN_COMPACT_AT = 10_000;
const MAX_COMPACT_AT = 10_000_000;

export interface ProfileCompaction {
  readonly profileId: string;
  readonly profileName: string;
  readonly autoCompact: boolean;
  readonly compactAt: number;
}

/** The automatic compaction setting that applies to a project's threads, from its profile. */
export function projectCompaction(
  profiles: ReadonlyArray<WorkspaceProfile>,
  projectId: string | null,
): ProfileCompaction | null {
  const profile = profiles.find(
    (candidate) => !candidate.archived && projectId && candidate.projectIds.includes(projectId),
  );
  return profile
    ? {
        profileId: profile.id,
        profileName: profile.name,
        autoCompact: profile.settings.autoCompact,
        compactAt: profile.settings.compactAt,
      }
    : null;
}

/** The server compacts only these providers' threads at the profile's size. */
export function compactsAtProfileSize(driver: string | null | undefined): boolean {
  return driver === "claudeAgent" || driver === "codex";
}

/** Sizes to offer: presets the model can reach, plus the saved size when it is not one of them. */
export function compactAtChoices(
  compaction: Pick<ProfileCompaction, "compactAt">,
  maxTokens: number | null | undefined,
): ReadonlyArray<number> {
  const reachable = PRESETS.filter((tokens) => !maxTokens || tokens < maxTokens);
  return [...new Set([...reachable, compaction.compactAt])].sort((a, b) => a - b);
}

/** Reads a typed size such as "150000", "150,000", "150k" or "1.5m", or null when it is not one. */
export function parseCompactAt(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)([km]?)$/iu.exec(text.replace(/[\s,_]/gu, ""));
  if (!match) return null;
  const unit = match[2]!.toLowerCase();
  const tokens = Math.round(Number(match[1]) * (unit === "m" ? 1e6 : unit === "k" ? 1e3 : 1));
  return tokens >= MIN_COMPACT_AT && tokens <= MAX_COMPACT_AT ? tokens : null;
}

/** Saves a chosen size, or turns automatic compaction off with null and keeps the size for later. */
export function setCompactionMutation(
  compaction: ProfileCompaction,
  compactAt: number | null,
): ProfileMutation {
  return {
    action: "setCompaction",
    id: compaction.profileId,
    autoCompact: compactAt !== null,
    compactAt: compactAt ?? compaction.compactAt,
  };
}

export const compactionOffLabel = (resolve: M = mSource): string =>
  resolve(msg("Only when nearly full"));

export const compactAtLabel = (tokens: string, resolve: M = mSource): string =>
  resolve(msg`At ${{ tokens }} tokens`);

export const customCompactAtLabel = (resolve: M = mSource): string => resolve(msg("Custom size"));

export const invalidCompactAtMessage = (resolve: M = mSource): string =>
  resolve(msg("Enter 10k tokens or more, such as 150k."));

export const compactionScopeMessage = (profile: string, resolve: M = mSource): string =>
  resolve(
    msg`Applies to every thread in the ${{ profile }} profile. T3 Code checks the size when a reply finishes.`,
  );

export const compactionUnsupportedMessage = (resolve: M = mSource): string =>
  resolve(msg("Only Claude and Codex threads compact at a chosen size."));

const CUSTOM = "custom";
const OFF = "off";

/** The sizes as native menu items; `readCompactionMenuItem` turns a pick back into a size. */
export function compactionMenuItems(
  compaction: ProfileCompaction,
  maxTokens: number | null | undefined,
  formatTokens: (tokens: number) => string,
  resolve: M = mSource,
): ReadonlyArray<{ readonly id: string; readonly title: string; readonly on: boolean }> {
  return [
    ...compactAtChoices(compaction, maxTokens).map((tokens) => ({
      id: String(tokens),
      title: compactAtLabel(formatTokens(tokens), resolve),
      on: compaction.autoCompact && tokens === compaction.compactAt,
    })),
    { id: OFF, title: compactionOffLabel(resolve), on: !compaction.autoCompact },
    { id: CUSTOM, title: customCompactAtLabel(resolve), on: false },
  ];
}

/** The size to save for a menu pick, null to turn compaction off, or "custom" to ask for one. */
export function readCompactionMenuItem(id: string): number | null | "custom" {
  return id === CUSTOM ? CUSTOM : id === OFF ? null : Number(id);
}

/** The composer control's label: the share used, or the tokens when the model reports no limit. */
export function contextUsageLabel(
  usage: { readonly usedTokens: number; readonly usedPercentage: number | null } | null,
  formatTokens: (tokens: number) => string,
): string {
  if (usage === null) return "0%";
  return usage.usedPercentage === null
    ? formatTokens(usage.usedTokens)
    : `${Math.round(usage.usedPercentage)}%`;
}
