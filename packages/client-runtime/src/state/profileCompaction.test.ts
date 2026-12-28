import { defaultProfileSettings, type WorkspaceProfile } from "@t3tools/contracts/profiles";
import { expect, it } from "vite-plus/test";

import { compactAtChoices, parseCompactAt, projectCompaction } from "./profileCompaction.ts";

const profile = (id: string, projectIds: string[], archived = false): WorkspaceProfile => ({
  id,
  name: id,
  description: "",
  icon: "",
  color: "",
  settings: { ...defaultProfileSettings, compactAt: 90_000 },
  archived,
  createdAt: "",
  updatedAt: "",
  projectIds,
});

it("reads the setting from the project's active profile", () => {
  const profiles = [profile("old", ["p"], true), profile("a", ["x"]), profile("b", ["p"])];
  expect(projectCompaction(profiles, "p")).toMatchObject({ profileId: "b", compactAt: 90_000 });
  expect(projectCompaction(profiles, "missing")).toBeNull();
  expect(projectCompaction(profiles, null)).toBeNull();
});

it("offers sizes the model can reach and keeps a custom one", () => {
  expect(compactAtChoices({ compactAt: 90_000 }, 200_000)).toEqual([
    40_000, 80_000, 90_000, 120_000,
  ]);
  expect(compactAtChoices({ compactAt: 400_000 }, 200_000)).toContain(400_000);
});

it("reads typed sizes and rejects ones that would compact constantly", () => {
  expect(["150000", "150,000", " 150K ", "1.5m"].map(parseCompactAt)).toEqual([
    150_000, 150_000, 150_000, 1_500_000,
  ]);
  expect(["", "0", "9999", "-50000", "150kk", "99m", "1e6"].map(parseCompactAt)).toEqual(
    Array(7).fill(null),
  );
});
