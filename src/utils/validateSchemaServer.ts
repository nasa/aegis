import path from "node:path";
import Ajv from "ajv";
import fs from "fs";
import type { MDAU } from "server/maestro/v2/types/mdau";

/** location of all the schemas */
export const SCHEMA_DIR = path.join(process.cwd(), ".local/schemas");

/** initialize a single ajv instance for the server to use */
const ajv = new Ajv({ verbose: true, allowUnionTypes: true, allErrors: true });

// Compile the schemas. Want to do this once because it's expensive.
// You can validate it against it multiple times after that by calling the function
// Add schemas below that you want to compile and then validate on

const missionSchema = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "mission.json"), "utf8"));
export const currentMissionValidator = ajv.compile<Mission>(missionSchema);

/**
 * History compaction (Migration20261028000000) validates documents before every later
 * migration has run, so this schema also accepts the shape those migrations expect as input.
 * Each later migration that changes the mission schema must be reflected here.
 */
type JsonSchemaObject = {
  properties: { [field: string]: unknown };
  required?: string[];
};
const legacyMissionSchema = structuredClone(missionSchema);
const legacyDefinitions = legacyMissionSchema.definitions;
const makeFieldsOptional = (schema: JsonSchemaObject, fields: readonly string[]) => {
  schema.required = schema.required?.filter((field) => !fields.includes(field));
};
// Migration20261030000000 adds `assets`; Migration20261104000000 adds `missionRequestedBy`.
makeFieldsOptional(legacyMissionSchema, ["assets", "missionRequestedBy"]);
/** Migration20261102000000 removes `description` from REXes. */
const legacyRexSchema: JsonSchemaObject = legacyMissionSchema.properties.rexes.additionalProperties;
legacyRexSchema.properties.description = { type: "string" };
// Migration20261109000000 adds `uncertaintyMeters` and `color` to position entries.
makeFieldsOptional(legacyDefinitions.PosEntry, ["uncertaintyMeters", "color"]);
// Migration20261119000000 replaces the planet radius and grid settings with `planet`.
delete legacyMissionSchema.properties.planet;
legacyMissionSchema.properties.gridSystem = { enum: ["moon-m2025", "earth-wgs84"] };
legacyMissionSchema.properties.planetRadius = { type: ["number", "null"] };
legacyMissionSchema.properties.usingLGRSCoordinates = { type: "boolean" };
legacyMissionSchema.properties.gridRenderMode = { enum: ["server-file", "dynamic-lgrs"] };
legacyMissionSchema.required = legacyMissionSchema.required
  .filter((field: string) => field !== "planet")
  .concat(["planetRadius", "usingLGRSCoordinates", "gridRenderMode"]);
/** Migration20261125000000 removes `ownerId` from EVAs, stations, POIs, REXes, and presets. */
const legacyOwnerIdSchemas: JsonSchemaObject[] = [
  legacyDefinitions.Eva,
  legacyDefinitions.Station,
  legacyDefinitions.POI,
  legacyRexSchema,
  legacyMissionSchema.properties.presets.additionalProperties,
];
for (const schema of legacyOwnerIdSchemas) {
  schema.properties.ownerId = { type: ["number", "null"] };
}
// Separate ids keep each branch's `#/definitions` references on its own copy of the definitions.
ajv.addSchema({ ...missionSchema, $id: "mission-current" });
ajv.addSchema({ ...legacyMissionSchema, $id: "mission-before-history-compaction" });
export const missionValidator = ajv.compile({
  anyOf: [{ $ref: "mission-current" }, { $ref: "mission-before-history-compaction" }],
});

/** Maegistro V2 for sendMDAU */
const mdauSchema = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "mdau.json"), "utf8"));
export const mdauSchemaValidator = ajv.compile<MDAU.MaestroDataAegisUses>(mdauSchema);

const missionFieldsSchema = JSON.parse(
  fs.readFileSync(path.join(SCHEMA_DIR, "missionFields.json"), "utf8")
);
export const missionFieldsValidator = ajv.compile<MissionFieldsUpdate>(missionFieldsSchema);
