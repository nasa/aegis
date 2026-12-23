import * as Automerge from "@automerge/automerge";
import { Migration20261208000000 } from "server/automerge/migrations/Migration20261208000000";
import { AUTOMERGE_MIGRATIONS } from "server/automerge/migrations";
import { generateBlankAction } from "store/storeUtils/action";
import { generateBlankAsset } from "store/storeUtils/asset";
import { generateBlankActionTemplate, generateBlankMission } from "store/storeUtils/mission";
import { generateBlankPoi } from "store/storeUtils/poi";
import { generateBlankPosType, generateBlankRex } from "store/storeUtils/rex";
import { generateBlankStation } from "store/storeUtils/station";

function createHandle(mission: Mission) {
  let doc = Automerge.from({ ...mission }) as unknown as Automerge.Doc<Mission>;
  const handle = {
    change: (callback: (m: Mission) => void) => {
      doc = Automerge.change(doc, callback);
    },
  } as DocHandle<Mission>;
  return { handle, getDoc: () => doc };
}

describe("normalize-emoji-icons migration", () => {
  it("is registered after the remove-owner-id migration", () => {
    const index = AUTOMERGE_MIGRATIONS.indexOf(Migration20261208000000);
    expect(index).toBeGreaterThan(0);
    expect(AUTOMERGE_MIGRATIONS[index - 1].version).toBe(20261125000000);
  });

  it("removes skin tones and replaces family emojis in every icon field", async () => {
    const stationTone = generateBlankStation({ icon: "1f469-1f3fd-200d-1f680" });
    const stationFamily = generateBlankStation({
      icon: "1f469-200d-1f469-200d-1f467-200d-1f466",
    });
    const stationLander = generateBlankStation({ icon: "landerIcon" });
    const stationNull = generateBlankStation({ icon: null });
    const poi = generateBlankPoi({ icon: "1f46a" });
    const action = generateBlankAction({ icon: "1F44D-1F3FF" });
    const asset = generateBlankAsset({ icon: "1f468-200d-1f469-200d-1f467-200d-1f466" });
    const actionTemplate = generateBlankActionTemplate({ icon: "270b-1f3fb" });
    const posType = generateBlankPosType({ icon: "1f9d1-1f3fe-200d-1f680" });
    const rex = generateBlankRex({ evaUuid: "eva-1", posTypes: [posType] });
    const { handle, getDoc } = createHandle(
      generateBlankMission({
        stations: {
          [stationTone.uuid]: stationTone,
          [stationFamily.uuid]: stationFamily,
          [stationLander.uuid]: stationLander,
          [stationNull.uuid]: stationNull,
        },
        pois: { [poi.uuid]: poi },
        actions: { [action.uuid]: action },
        assets: { [asset.uuid]: asset },
        actionTemplates: { "template-1": actionTemplate },
        rexes: { [rex.uuid]: rex },
      })
    );

    await Migration20261208000000.migrate(handle, null);

    const doc = getDoc();
    expect(doc.stations[stationTone.uuid].icon).toBe("1f469-200d-1f680");
    expect(doc.stations[stationFamily.uuid].icon).toBe("1f465");
    expect(doc.stations[stationLander.uuid].icon).toBe("landerIcon");
    expect(doc.stations[stationNull.uuid].icon).toBeNull();
    expect(doc.pois[poi.uuid].icon).toBe("1f465");
    expect(doc.actions[action.uuid].icon).toBe("1f44d");
    expect(doc.assets[asset.uuid].icon).toBe("1f465");
    expect(doc.actionTemplates["template-1"].icon).toBe("270b");
    expect(doc.rexes[rex.uuid].posTypes[0].icon).toBe("1f9d1-200d-1f680");
  });

  it("makes no change when every icon is already supported", async () => {
    const station = generateBlankStation({ icon: "1F680" });
    const poi = generateBlankPoi({ icon: "2764-fe0f" });
    const { handle, getDoc } = createHandle(
      generateBlankMission({
        stations: { [station.uuid]: station },
        pois: { [poi.uuid]: poi },
      })
    );
    const heads = Automerge.getHeads(getDoc());

    await Migration20261208000000.migrate(handle, null);

    expect(Automerge.getHeads(getDoc())).toEqual(heads);
  });
});
