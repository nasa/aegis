import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { generateAutomergeUrl } from "@automerge/automerge-repo";
import STMEdit from "components/admin/stmEdit";
import { generateBlankMission } from "store/storeUtils/mission";
import {
  generateBlankStmLvl1,
  generateBlankStmLvl2,
  generateBlankStmLvl3,
} from "store/storeUtils/stm";
import { createReactHarness, type ReactHarness } from "./map/helpers/reactBrowserHarness";

let mission: Mission;

vi.mock("utils/useDocSelector", () => ({
  useDocSelector: (_url: unknown, selector: (doc: Mission) => unknown) => selector(mission),
}));

const url = generateAutomergeUrl();
const level1A = generateBlankStmLvl1({ numbering: "1", name: "Level1 A" });
const level1B = generateBlankStmLvl1({ numbering: "2", name: "Level1 B" });
const level2A1 = generateBlankStmLvl2({ numbering: "a", name: "A1", level1Uuid: level1A.uuid });
const level2A2 = generateBlankStmLvl2({ numbering: "b", name: "A2", level1Uuid: level1A.uuid });
const level2B1 = generateBlankStmLvl2({ numbering: "a", name: "B1", level1Uuid: level1B.uuid });

let harness: ReactHarness;
const changeMission = (update: (m: Mission) => void) => update(mission);

beforeEach(() => {
  mission = generateBlankMission({ id: 42 });
  harness = createReactHarness();
});

afterEach(() => harness.unmount());

function render(level1s: STMLevel1[], level2s: STMLevel2[]) {
  harness.render(
    <STMEdit
      changeMission={changeMission}
      missionId={42}
      automergeUrl={url}
      allLevel1s={level1s}
      allLevel2s={level2s}
      allLevel3s={[generateBlankStmLvl3({ level2Uuid: level2A1.uuid })]}
    />
  );
}

function byId(id: string) {
  return page.elementLocator(harness.container.querySelector(`#${id}`));
}

describe("STM edit selection", () => {
  it("adds a new level2 under the first remaining level1 after the selected level1 is deleted", async () => {
    render([level1A, level1B], [level2A1, level2B1]);
    await page.getByLabelText("Select Level1").selectOptions(level1B.uuid);
    await expect.element(page.getByLabelText("Select Level2")).toHaveValue(level2B1.uuid);

    // Level1 B and its level2 are deleted by another editor.
    render([level1A], [level2A1]);
    await expect.element(page.getByLabelText("Select Level1")).toHaveValue(level1A.uuid);
    await expect.element(page.getByLabelText("Select Level2")).toHaveValue(level2A1.uuid);

    await byId("newLevel2Name").fill("New level2");
    await page.getByRole("button", { name: "Add New Level2 to Level1" }).click();
    const added = Object.values(mission.stmLevel2s ?? {});
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ name: "New level2", level1Uuid: level1A.uuid });
  });

  it("adds a new level3 under the first remaining level2 after the selected level2 is deleted", async () => {
    render([level1A, level1B], [level2A1, level2A2, level2B1]);
    await page.getByLabelText("Select Level2").selectOptions(level2A2.uuid);

    render([level1A, level1B], [level2A1, level2B1]);
    await expect.element(page.getByLabelText("Select Level2")).toHaveValue(level2A1.uuid);

    await byId("newLevel3Name").fill("New level3");
    await page.getByRole("button", { name: "Add New Level3 to Level2" }).click();
    const added = Object.values(mission.stmLevel3s ?? {});
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ name: "New level3", level2Uuid: level2A1.uuid });
  });
});
