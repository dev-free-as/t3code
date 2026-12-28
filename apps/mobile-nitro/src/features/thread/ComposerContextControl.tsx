import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { threadContextWindow } from "@t3tools/client-runtime/state/context-window";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import {
  compactionMenuItems,
  compactsAtProfileSize,
  contextUsageLabel,
  customCompactAtLabel,
  invalidCompactAtMessage,
  parseCompactAt,
  projectCompaction,
  readCompactionMenuItem,
  setCompactionMutation,
} from "@t3tools/client-runtime/state/profile-compaction";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { WorkspaceProfile } from "@t3tools/contracts/profiles";
import { formatTokens } from "@t3tools/shared/usageFormat";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { useTheme } from "../../ui/theme.ts";
import { alert, prompt } from "../../ui/uikit.ts";

const NO_PROFILES = Atom.make(AsyncResult.initial<ReadonlyArray<WorkspaceProfile>>());

const selectContext = (structure: ThreadStructure | null) =>
  structure && {
    projectId: structure.thread.projectId,
    usage: threadContextWindow(structure, structure.visibleTurnItems),
  };

/** apps/mobile's ComposerContextControl: context used, and the size at which the profile compacts. */
export function ComposerContextControl(props: {
  readonly threadRef: ScopedThreadRef;
  readonly driver: string | null;
}) {
  const { environmentId } = props.threadRef;
  const theme = useTheme();
  const m = useMessages();
  const context = useAtomValue(
    environmentThreadDetails.structureValueAtom(props.threadRef, selectContext),
  );
  const writable = useAtomValue(serverEnvironment.mutateProfile.permissionAtom(environmentId));
  const profilesAtom =
    writable && compactsAtProfileSize(props.driver)
      ? serverEnvironment.listProfiles({ environmentId, input: {} })
      : NO_PROFILES;
  const profiles = AsyncResult.getOrElse(useAtomValue(profilesAtom), () => []);
  const refresh = useAtomRefresh(profilesAtom);
  if (context === null) return null;
  const { usage } = context;
  const compaction = projectCompaction(profiles, context.projectId);
  if (compaction === null && usage === null) return null;
  const label = contextUsageLabel(usage, formatTokens);

  const save = async (compactAt: number | null) => {
    if (compaction === null) return;
    const result = await runAtomCommand(appAtomRegistry, serverEnvironment.mutateProfile, {
      environmentId,
      input: setCompactionMutation(compaction, compactAt),
    });
    if (result._tag === "Failure") alert(m(msg("Could not save the compaction size")), "");
    refresh();
  };
  const pick = async (id: string) => {
    const choice = readCompactionMenuItem(id);
    if (choice !== "custom") return save(choice);
    const value = await prompt({
      title: customCompactAtLabel(m),
      initialValue: String(compaction?.compactAt ?? ""),
      confirmText: m(msg("Save")),
    });
    if (value === undefined) return;
    const compactAt = parseCompactAt(value);
    if (compactAt === null) alert(customCompactAtLabel(m), invalidCompactAtMessage(m));
    else await save(compactAt);
  };
  const group = m(msg("Automatic context compaction"));
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        height: 40,
        paddingLeft: 6,
        paddingRight: 6,
        flexShrink: 0,
      }}
    >
      <Text fontSize={13} fontWeight="medium" color={theme.muted} numberOfLines={1}>
        {label}
      </Text>
      {compaction === null ? null : (
        <MenuOverlay
          accessibilityTitle={m(msg`Context: ${{ label }} used`)}
          items={compactionMenuItems(compaction, usage?.maxTokens, formatTokens, m).map((item) => ({
            ...item,
            group,
          }))}
          onSelect={(id) => void pick(id)}
        />
      )}
    </View>
  );
}
