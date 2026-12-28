import { useAtomValue } from "@effect/atom-react";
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
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { useGT, useMessages } from "gt-react-native";

import { ComposerInlineControl } from "../../components/ComposerToolbar";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useThreadStructureValue } from "../../state/use-thread-detail";

const selectContextWindow = (structure: ThreadStructure | null) =>
  structure && threadContextWindow(structure, structure.visibleTurnItems);

/** How full the context is; tapping it picks the size at which this profile's threads compact. */
export function ComposerContextControl(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** Null for a draft, which has no usage yet. */
  readonly threadRef: ScopedThreadRef | null;
  readonly driver: string | undefined;
  readonly size: "regular" | "large";
}) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const usage = useThreadStructureValue(props.threadRef, selectContextWindow);
  const writable = useAtomValue(serverEnvironment.mutateProfile.permissionAtom(environmentId));
  const profiles = useEnvironmentQuery(
    writable && compactsAtProfileSize(props.driver)
      ? serverEnvironment.listProfiles({ environmentId, input: {} })
      : null,
  );
  const mutate = useAtomCommand(serverEnvironment.mutateProfile, { reportFailure: false });
  const compaction = projectCompaction(profiles.data ?? [], props.projectId);
  const label = contextUsageLabel(usage, formatTokens);
  const control = (
    <ComposerInlineControl
      size={props.size}
      label={label}
      accessibilityLabel={gt`Context: ${{ label }} used`}
      showChevron={false}
      static={compaction === null}
    />
  );
  if (compaction === null) return usage === null ? null : control;

  const save = async (compactAt: number | null) => {
    const result = await mutate({
      environmentId,
      input: setCompactionMutation(compaction, compactAt),
    });
    if (result._tag === "Failure") {
      Dialog.alert(
        gt`Could not save the compaction size`,
        formatEnvironmentQueryError(result.cause, m),
      );
    }
    profiles.refresh();
  };
  const pick = (id: string) => {
    const choice = readCompactionMenuItem(id);
    if (choice !== "custom") return void save(choice);
    void Dialog.prompt({
      title: customCompactAtLabel(m),
      initialValue: String(compaction.compactAt),
      confirmText: gt`Save`,
      onConfirm: (value) => {
        const compactAt = parseCompactAt(value);
        if (compactAt === null) Dialog.alert(customCompactAtLabel(m), invalidCompactAtMessage(m));
        else void save(compactAt);
      },
    });
  };
  return (
    <Menu
      title={gt`Automatic context compaction`}
      actions={compactionMenuItems(compaction, usage?.maxTokens, formatTokens, m).map((item) => ({
        id: item.id,
        title: item.title,
        state: item.on ? "on" : "off",
      }))}
      onOpenMenu={profiles.refresh}
      onPressAction={({ nativeEvent }) => pick(nativeEvent.event)}
    >
      {control}
    </Menu>
  );
}
