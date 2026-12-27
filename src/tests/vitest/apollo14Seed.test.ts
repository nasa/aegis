/**
 * apollo14Seed.test.ts
 *
 * Guards the static "Apollo 14" demo seed data against schema drift. The seed
 * mission is hand-authored (see `apollo14SeedData.ts`), so it can silently fall
 * out of sync with the `Mission` type. These tests catch that by validating the
 * built mission against `currentMissionValidator` (compiled from the generated
 * `.local/schemas/mission.json`) and by checking internal referential integrity.
 */
import { currentMissionValidator } from "utils/validateSchemaServer";
import { selectAsPlannedStations } from "store/selectors";
import { getEvaColumns } from "utils/evaReportColumns";
import { computeColumnCoverage } from "utils/stmEvaCoverage";
import {
  apollo14Layers,
  apollo14Preset,
  apollo14StmRules,
  apollo14Sublayers,
  buildApollo14Mission,
  stampMissionId,
} from "server/automerge/seeder/apollo14SeedData";

const HILLSHADE_SUBLAYER_UUID = "a1000000-0000-4000-9000-000000000002";
const AQUA_EVA_UUID = "469d97d4-dbdb-4865-b952-0af9e497a324";
const AQUA_START_MS = Date.parse("2026-10-25T14:00:00.000Z");

const VALID_SUBLAYER_TYPES: SublayerType[] = ["vector", "tile", "vector-tile"];

describe("Apollo 14 seed data", () => {
  describe("buildApollo14Mission()", () => {
    it("passes the generated Mission JSON schema (drift guard)", () => {
      const mission = buildApollo14Mission();
      const valid = currentMissionValidator(structuredClone(mission));
      expect(
        valid,
        `Seed mission failed currentMissionValidator - seed is out of date from the Mission schema:\n${JSON.stringify(
          currentMissionValidator.errors,
          null,
          2
        )}`
      ).toBe(true);
    });

    it("uses a placeholder id of 1 before the runner stamps the real id", () => {
      const mission = buildApollo14Mission();
      expect(mission.id).toBe(1);
    });

    it("stampMissionId stamps the assigned id onto the mission", () => {
      const mission = buildApollo14Mission();
      stampMissionId(mission, 42);
      expect(mission.id).toBe(42);
    });

    it("has referentially-intact EVA sequences and REX eva refs", () => {
      const mission = buildApollo14Mission();
      const stationUuids = new Set(Object.keys(mission.stations));
      const traverseUuids = new Set(Object.keys(mission.traverses));
      const evaUuids = new Set(Object.keys(mission.evas));

      for (const eva of Object.values(mission.evas)) {
        // The sequence starts and ends with the egress/ingress stations.
        expect(eva.sequence[0]?.type).toBe("station");
        expect(eva.sequence[eva.sequence.length - 1]?.type).toBe("station");

        // Every sequence item resolves to a station or traverse of its type.
        for (const item of eva.sequence) {
          const pool = item.type === "station" ? stationUuids : traverseUuids;
          expect(
            pool.has(item.uuid),
            `EVA "${eva.name}" sequence ${item.type} uuid ${item.uuid} is dangling`
          ).toBe(true);
        }
      }

      for (const rex of Object.values(mission.rexes)) {
        expect(
          rex.evaUuid !== null && evaUuids.has(rex.evaUuid),
          `REX "${rex.name}" evaUuid ${rex.evaUuid} does not resolve to an EVA`
        ).toBe(true);
      }
    });

    it("has referentially-intact actions, action definitions, and station links", () => {
      const mission = buildApollo14Mission();
      const stationUuids = new Set(Object.keys(mission.stations));
      const traverseUuids = new Set(Object.keys(mission.traverses));
      const poiUuids = new Set(Object.keys(mission.pois));
      const actionUuids = new Set(Object.keys(mission.actions));
      const verbUuids = new Set(Object.keys(mission.actionDefinitions?.verbs ?? {}));
      const nounUuids = new Set(Object.keys(mission.actionDefinitions?.nouns ?? {}));
      const adjectiveUuids = new Set(Object.keys(mission.actionDefinitions?.adjectives ?? {}));

      for (const action of Object.values(mission.actions)) {
        // Every action is attached to exactly one existing owner (station/poi/traverse).
        const owners = [
          action.stationUuid && stationUuids.has(action.stationUuid),
          action.poiUuid && poiUuids.has(action.poiUuid),
          action.traverseUuid && traverseUuids.has(action.traverseUuid),
        ].filter(Boolean);
        expect(
          owners.length,
          `Action "${action.name}" (${action.uuid}) is orphaned or references a missing owner`
        ).toBe(1);

        // Its verb/noun/adjective definitions resolve to the mission's actionDefinitions.
        const def = action.actionDefinition;
        if (def?.verbUuid) expect(verbUuids.has(def.verbUuid)).toBe(true);
        if (def?.nounUuid) expect(nounUuids.has(def.nounUuid)).toBe(true);
        if (def?.adjectiveUuid) expect(adjectiveUuids.has(def.adjectiveUuid)).toBe(true);
      }

      // Station action/poi order lists reference only existing entities, and a station-owned
      // action appears in its station's actionOrderUuids.
      for (const station of Object.values(mission.stations)) {
        for (const actionUuid of station.actionOrderUuids) {
          expect(
            actionUuids.has(actionUuid),
            `Station "${station.name}" actionOrderUuid ${actionUuid} is dangling`
          ).toBe(true);
        }
        for (const poiUuid of station.poiUuids) {
          expect(
            poiUuids.has(poiUuid),
            `Station "${station.name}" poiUuid ${poiUuid} is dangling`
          ).toBe(true);
        }
      }
      for (const action of Object.values(mission.actions)) {
        if (action.stationUuid) {
          expect(
            mission.stations[action.stationUuid].actionOrderUuids.includes(action.uuid),
            `Action "${action.name}" is not listed in station ${action.stationUuid} actionOrderUuids`
          ).toBe(true);
        }
      }
    });

    it("keeps every seeded user station visible in the planning view", () => {
      // A station tied to an EVA that has an execution REX is hidden from the
      // as-planned station list (see selectAsPlannedStations). The demo seed is a
      // pure planning mission, so all seeded user stations must remain visible.
      // Lander stations are auto-managed and are never offered for planning.
      const mission = buildApollo14Mission();
      const visibleUuids = new Set(selectAsPlannedStations(mission).map((s) => s.uuid));
      for (const [uuid, station] of Object.entries(mission.stations)) {
        if (station.isLanderXgress) {
          expect(visibleUuids.has(uuid), `Lander station ${uuid} must not be planned`).toBe(false);
          continue;
        }
        expect(visibleUuids.has(uuid), `Seeded station ${uuid} is hidden from planning`).toBe(true);
      }
    });

    it("matches the 2 m DEM and seeds EVA start time plus STM coverage rules", () => {
      const mission = buildApollo14Mission();
      expect(mission.demFilePath).toBe("Data/NAC_DTM_APOLLO14.TIF");
      expect(mission.demResolution).toBe(2);

      const aqua = mission.evas[AQUA_EVA_UUID];
      expect(aqua?.name).toBe("Aqua");
      expect(aqua?.datetime).toBe(AQUA_START_MS);

      const level3Uuids = new Set(Object.keys(mission.stmLevel3s));
      const verbUuids = new Set(Object.keys(mission.actionDefinitions?.verbs ?? {}));
      const nounUuids = new Set(Object.keys(mission.actionDefinitions?.nouns ?? {}));
      const adjectiveUuids = new Set(Object.keys(mission.actionDefinitions?.adjectives ?? {}));
      expect(Object.keys(mission.stmRules)).toEqual(apollo14StmRules.map((rule) => rule.uuid));

      for (const rule of Object.values(mission.stmRules)) {
        expect(
          level3Uuids.has(rule.stmUuid),
          `STM rule ${rule.uuid} references missing level 3`
        ).toBe(true);
        for (const uuid of rule.verbUuids) expect(verbUuids.has(uuid)).toBe(true);
        for (const uuid of rule.nounUuids) expect(nounUuids.has(uuid)).toBe(true);
        for (const uuid of rule.adjectiveUuids) expect(adjectiveUuids.has(uuid)).toBe(true);
      }

      const aquaColumn = getEvaColumns(mission).find((column) => column.evaUuid === AQUA_EVA_UUID);
      if (!aquaColumn) throw new Error("Aqua EVA column is missing from the seed mission");
      const coverage = computeColumnCoverage({
        mission,
        level3s: Object.values(mission.stmLevel3s),
        rules: Object.values(mission.stmRules),
        column: aquaColumn,
        rexStatusFilter: "all",
      });
      const satisfied = Object.values(coverage).filter((level) => level.status === "satisfied");
      expect(satisfied).toHaveLength(apollo14StmRules.length);
    });
  });

  describe("apollo14Layers and apollo14Sublayers", () => {
    it("are non-empty", () => {
      expect(apollo14Layers.length).toBeGreaterThan(0);
      expect(apollo14Sublayers.length).toBeGreaterThan(0);
    });

    it("has sublayers with valid types and tile paths, all linked to a seeded layer", () => {
      const layerUuids = new Set(apollo14Layers.map((l) => l.uuid));
      for (const sublayer of apollo14Sublayers) {
        expect(VALID_SUBLAYER_TYPES).toContain(sublayer.type);
        expect(
          layerUuids.has(sublayer.layerUuid),
          `sublayer ${sublayer.uuid} references missing layer ${sublayer.layerUuid}`
        ).toBe(true);
        if (sublayer.type === "tile") {
          expect(sublayer.path.length).toBeGreaterThan(0);
        }
      }
    });
  });

  describe("apollo14Preset", () => {
    // Flat list of every seeded layer/sublayer uuid.
    const layerUuids = new Set(apollo14Layers.map((l) => l.uuid));
    const sublayerUuids = new Set(apollo14Sublayers.map((s) => s.uuid));

    it("is the mission default", () => {
      expect(apollo14Preset.missionDefault).toBe(true);
    });

    it("references only existing sublayers in its controls", () => {
      const controlKeys = Object.keys(apollo14Preset.mapSublayerControls);
      // A control exists for every seeded sublayer, and no control is dangling.
      expect(new Set(controlKeys)).toEqual(sublayerUuids);
      for (const [key, control] of Object.entries(apollo14Preset.mapSublayerControls)) {
        expect(control.sublayerUuid).toBe(key);
        expect(sublayerUuids.has(control.sublayerUuid)).toBe(true);
      }
    });

    it("has a layerOrder that references existing layers and sublayers", () => {
      for (const order of apollo14Preset.layerOrder) {
        expect(
          layerUuids.has(order.layerUuid),
          `layerOrder layerUuid ${order.layerUuid} is dangling`
        ).toBe(true);
        for (const sublayerUuid of order.sublayerUuids) {
          expect(
            sublayerUuids.has(sublayerUuid),
            `layerOrder sublayerUuid ${sublayerUuid} is dangling`
          ).toBe(true);
        }
      }
    });

    it("shows the hillshade above the opaque ortho with multiply blending", () => {
      const hillshade = apollo14Preset.mapSublayerControls[HILLSHADE_SUBLAYER_UUID];
      expect(hillshade.visible).toBe(true);
      expect(hillshade.style.blendMode).toBe("multiply");
      expect(apollo14Preset.layerOrder[0]?.sublayerUuids).toEqual([
        "a1000000-0000-4000-9000-000000000004",
        HILLSHADE_SUBLAYER_UUID,
        "a1000000-0000-4000-9000-000000000001",
      ]);
    });
  });
});
