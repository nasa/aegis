import { Migration20260416000000 } from "server/automerge/migrations/Migration20260416000000";
import { Migration20260528000000 } from "server/automerge/migrations/Migration20260528000000";
import { Migration20260717000000 } from "server/automerge/migrations/Migration20260717000000";
import { Migration20260722000000 } from "server/automerge/migrations/Migration20260722000000";
import { Migration20260806000000 } from "server/automerge/migrations/Migration20260806000000";
import { Migration20260807000000 } from "server/automerge/migrations/Migration20260807000000";
import { Migration20260809000000 } from "server/automerge/migrations/Migration20260809000000";
import { Migration20260810000000 } from "server/automerge/migrations/Migration20260810000000";
import { Migration20260901000000 } from "server/automerge/migrations/Migration20260901000000";
import { Migration20260902000000 } from "server/automerge/migrations/Migration20260902000000";
import { Migration20260909000000 } from "server/automerge/migrations/Migration20260909000000";
import { Migration20260930000000 } from "server/automerge/migrations/Migration20260930000000";
import { Migration20261001000000 } from "server/automerge/migrations/Migration20261001000000";
import { Migration20261007000000 } from "server/automerge/migrations/Migration20261007000000";
import { Migration20261009000000 } from "server/automerge/migrations/Migration20261009000000";
import { Migration20261014000000 } from "server/automerge/migrations/Migration20261014000000";
import { Migration20261015000000 } from "server/automerge/migrations/Migration20261015000000";
import { Migration20261022000000 } from "server/automerge/migrations/Migration20261022000000";
import { Migration20261022010000 } from "server/automerge/migrations/Migration20261022010000";
import { Migration20261026000000 } from "server/automerge/migrations/Migration20261026000000";
import { Migration20261028000000 } from "server/automerge/migrations/Migration20261028000000";
import { Migration20261030000000 } from "server/automerge/migrations/Migration20261030000000";
import { Migration20261102000000 } from "server/automerge/migrations/Migration20261102000000";
import { Migration20261104000000 } from "server/automerge/migrations/Migration20261104000000";
import { Migration20261109000000 } from "server/automerge/migrations/Migration20261109000000";
import { Migration20261110000000 } from "server/automerge/migrations/Migration20261110000000";
import { Migration20261119000000 } from "server/automerge/migrations/Migration20261119000000";
import { Migration20261125000000 } from "server/automerge/migrations/Migration20261125000000";
import { Migration20261208000000 } from "server/automerge/migrations/Migration20261208000000";

import type {
  AutomergeMigration,
  AutomergeMigrationIdentity,
} from "server/automerge/migrations/types";

export const AUTOMERGE_MIGRATIONS: readonly AutomergeMigration[] = [
  Migration20260416000000,
  Migration20260528000000,
  Migration20260717000000,
  Migration20260722000000,
  Migration20260806000000,
  Migration20260807000000,
  Migration20260809000000,
  Migration20260810000000,
  Migration20260901000000,
  Migration20260902000000,
  Migration20260909000000,
  Migration20260930000000,
  Migration20261001000000,
  Migration20261007000000,
  Migration20261009000000,
  Migration20261014000000,
  Migration20261015000000,
  Migration20261022000000,
  Migration20261022010000,
  Migration20261026000000,
  Migration20261028000000,
  Migration20261030000000,
  Migration20261102000000,
  Migration20261104000000,
  Migration20261109000000,
  Migration20261110000000,
  Migration20261119000000,
  Migration20261125000000,
  Migration20261208000000,
];

export const getPendingAutomergeMigrations = (
  registered: readonly AutomergeMigration[],
  completed: readonly AutomergeMigrationIdentity[]
): AutomergeMigration[] => {
  for (let index = 0; index < registered.length; index += 1) {
    const migration = registered[index];
    const previous = registered[index - 1];
    if (previous && migration.version <= previous.version) {
      throw new Error("Automerge migrations must have unique, ascending versions");
    }
  }

  const registeredByVersion = new Map(
    registered.map((migration) => [migration.version, migration.name])
  );
  const completedByVersion = new Map<number, string>();

  for (const migration of completed) {
    const registeredName = registeredByVersion.get(migration.version);
    if (registeredName === undefined) {
      throw new Error(
        `Database contains unknown automerge migration ${migration.version}-${migration.name}`
      );
    }
    if (registeredName !== migration.name) {
      throw new Error(
        `Automerge migration version ${migration.version} was recorded as "${migration.name}", not "${registeredName}"`
      );
    }
    completedByVersion.set(migration.version, migration.name);
  }

  return registered.filter(({ version }) => !completedByVersion.has(version));
};
