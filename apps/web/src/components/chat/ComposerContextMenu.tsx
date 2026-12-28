import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import {
  compactAtChoices,
  compactAtLabel,
  compactionOffLabel,
  compactionScopeMessage,
  compactionUnsupportedMessage,
  compactsAtProfileSize,
  customCompactAtLabel,
  invalidCompactAtMessage,
  parseCompactAt,
  projectCompaction,
  setCompactionMutation,
} from "@t3tools/client-runtime/state/profile-compaction";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { WorkspaceProfile } from "@t3tools/contracts/profiles";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { compactionLimit } from "@t3tools/shared/claudeCompaction";
import { useGT, useMessages } from "gt-react";
import { use, useState } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerControl } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";

const OFF = "off";

interface ComposerContextMenuProps {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly driver: ProviderDriverKind;
  readonly usage: ContextWindowSnapshot | null;
}

/** How full the context is, beside Send, and the size at which this profile's threads compact. */
export function ComposerContextMenu(props: ComposerContextMenuProps) {
  const { environmentId, usage } = props;
  const gt = useGT();
  const locale = useFormattingLocale();
  const registry = use(RegistryContext);
  const composerFloatingLayerProps = useComposerMenuProps();
  const used = usage?.usedPercentage == null ? null : Math.round(usage.usedPercentage);
  const label =
    used !== null
      ? gt`Context: ${{ used }}% used`
      : usage
        ? gt`Context: ${{ usedTokens: formatContextWindowTokens(usage.usedTokens, locale) }} tokens used`
        : gt`Context window`;
  return (
    <Popover
      onOpenChange={(open) => {
        // Another client may have changed the profile since this one last read it.
        if (open) registry.refresh(serverEnvironment.listProfiles({ environmentId, input: {} }));
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger render={<ComposerControl className="px-1.5" aria-label={label} />} />
          }
        >
          <ContextRing used={used} />
        </TooltipTrigger>
        <TooltipPopup side="top">{label}</TooltipPopup>
      </Tooltip>
      <PopoverPopup side="top" align="end" width="sm" {...composerFloatingLayerProps}>
        <ContextMenuContent {...props} used={used} />
      </PopoverPopup>
    </Popover>
  );
}

function usageTone(used: number | null): string {
  if (used !== null && used >= 90) return "text-error";
  if (used !== null && used >= 80) return "text-warning";
  return "text-current";
}

function ContextRing({ used }: { readonly used: number | null }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" fill="none" strokeWidth="2" className="size-4 -rotate-90">
      <circle cx="8" cy="8" r="6" stroke="currentColor" className="opacity-25" />
      {used ? (
        <circle
          cx="8"
          cy="8"
          r="6"
          pathLength="100"
          stroke="currentColor"
          strokeDasharray={`${used} 100`}
          className={usageTone(used)}
        />
      ) : null}
    </svg>
  );
}

function ContextMenuContent({
  environmentId,
  projectId,
  driver,
  usage,
  used,
}: ComposerContextMenuProps & { readonly used: number | null }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const query = useEnvironmentQuery(serverEnvironment.listProfiles({ environmentId, input: {} }));
  const writable = useAtomValue(serverEnvironment.mutateProfile.permissionAtom(environmentId));
  const mutate = useAtomCommand(serverEnvironment.mutateProfile, { reportFailure: false });
  const [saved, setSaved] = useState<ReadonlyArray<WorkspaceProfile> | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [custom, setCustom] = useState("");
  const tokens = (value: number) => formatContextWindowTokens(value, locale);

  const compaction = compactsAtProfileSize(driver)
    ? projectCompaction(saved ?? query.data ?? [], projectId)
    : null;
  const maxTokens = usage?.maxTokens || null;
  const limit = compaction?.autoCompact
    ? compactionLimit(compaction.compactAt, usage ?? {})
    : (usage?.autoCompactThreshold ?? null);

  const save = async (compactAt: number | null) => {
    if (compaction === null || saving) return;
    setSaving(true);
    setFailure(null);
    const result = await mutate({
      environmentId,
      input: setCompactionMutation(compaction, compactAt),
    });
    setSaving(false);
    if (result._tag === "Failure") {
      setFailure(formatEnvironmentQueryError(result.cause, m));
      return;
    }
    setSaved(result.value);
    setCustom("");
    query.refresh();
  };

  return (
    <div className="grid gap-3 text-sm">
      <div className="grid gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-medium">{gt`Context window`}</span>
          {usage ? (
            <span className="text-muted-foreground text-xs tabular-nums">
              {maxTokens === null
                ? tokens(usage.usedTokens)
                : `${tokens(usage.usedTokens)} / ${tokens(maxTokens)}`}
            </span>
          ) : null}
        </div>
        {used !== null && maxTokens !== null ? (
          <div aria-hidden className="relative h-1 rounded-full bg-muted-foreground/25">
            <div
              className={cn("absolute inset-y-0 left-0 rounded-full bg-current", usageTone(used))}
              style={{ width: `${used}%` }}
            />
            {limit !== null && limit < maxTokens ? (
              <div
                className="absolute -top-1 h-3 w-px bg-foreground/75"
                style={{ left: `${(limit / maxTokens) * 100}%` }}
              />
            ) : null}
          </div>
        ) : null}
        <p className="text-muted-foreground text-xs">
          {usage === null
            ? gt`Usage appears after the first reply.`
            : limit !== null
              ? gt({
                  context: "token count at which the context is compacted automatically",
                })`Compacts at ${{ tokens: tokens(limit) }}`
              : gt`Context compacts automatically when needed.`}
        </p>
      </div>
      {compaction ? (
        <div className="grid gap-2 border-t pt-3">
          <span className="font-medium" id="composer-compaction-heading">
            {gt`Automatic context compaction`}
          </span>
          <RadioGroup
            aria-labelledby="composer-compaction-heading"
            disabled={!writable || saving}
            value={compaction.autoCompact ? String(compaction.compactAt) : OFF}
            onValueChange={(value) => void save(value === OFF ? null : Number(value))}
          >
            <div className="grid gap-1.5">
              {compactAtChoices(compaction, maxTokens).map((choice) => (
                <label key={choice} className="flex items-center gap-2">
                  <Radio value={String(choice)} />
                  {compactAtLabel(tokens(choice), m)}
                </label>
              ))}
              <label className="flex items-center gap-2">
                <Radio value={OFF} />
                {compactionOffLabel(m)}
              </label>
            </div>
          </RadioGroup>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              // The popover portals out of the composer, but React still bubbles its events there.
              event.stopPropagation();
              const compactAt = parseCompactAt(custom);
              if (compactAt === null) setFailure(invalidCompactAtMessage(m));
              else void save(compactAt);
            }}
          >
            <Input
              size="sm"
              placeholder="150k"
              aria-label={customCompactAtLabel(m)}
              disabled={!writable || saving}
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={!writable || saving || !custom}
            >
              {gt`Save`}
            </Button>
          </form>
          {failure ? (
            <p role="alert" className="text-destructive text-xs">
              {failure}
            </p>
          ) : null}
          <p className="text-muted-foreground text-xs">
            {compactionScopeMessage(compaction.profileName, m)}
          </p>
        </div>
      ) : compactsAtProfileSize(driver) ? null : (
        <p className="border-t pt-3 text-muted-foreground text-xs">
          {compactionUnsupportedMessage(m)}
        </p>
      )}
    </div>
  );
}
