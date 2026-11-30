// @vitest-environment node
import * as Automerge from "@automerge/automerge";
import { isValidAutomergeUrl, Repo } from "@automerge/automerge-repo/slim";
import type { AutomergeUrl, DocHandle } from "@automerge/automerge-repo/slim";
import { MikroORM } from "@mikro-orm/postgresql";
import type pg from "pg";
import { PostgresStorageAdapter } from "server/automerge/automerge-storage-adapter-postgres";
import { migrateDocuments } from "server/automerge/migrateDocuments";
import { AUTOMERGE_MIGRATIONS } from "server/automerge/migrations";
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
import { Doc_Listing_db } from "server/database/models/doc_listing.model";
import { globalValues } from "server/express/global";
import { generateBlankEVA } from "store/storeUtils/eva";
import { generateBlankFolder } from "store/storeUtils/folder";
import { generateBlankMission } from "store/storeUtils/mission";
import { generateBlankPoi } from "store/storeUtils/poi";
import { generateBlankPreset } from "store/storeUtils/preset";
import { generateBlankPosEntry, generateBlankRex } from "store/storeUtils/rex";
import { generateBlankStation } from "store/storeUtils/station";

describe("clear Automerge document history", () => {
  let pool: pg.Pool;
  let orm: MikroORM;
  let storage: PostgresStorageAdapter;
  let repos: Repo[];
  const originalRepo = globalValues.automergeRepo;

  beforeAll(async () => {
    orm = await MikroORM.init({
      user: "postgres",
      host: process.env.DB_HOST,
      dbName: process.env.DB_NAME,
      password: process.env.DB_PASS,
      port: 5432,
      entities: [Doc_Listing_db],
      schema: "pg_temp",
      pool: { min: 1, max: 1, idleTimeoutMillis: 0 },
    });
    pool = await orm.em.fork().getConnection().getNativeClient();
    // A single pooled connection keeps the ORM and storage adapter on the temporary tables.
    await pool.query(`create temporary table "doc_listing_db" (
      "mission_id" integer primary key, "automerge_url" text not null,
      "version" integer not null default 1
    )`);
    await pool.query(`create temporary table "automerge_native_db" (
      "key" bytea[] primary key, "value" bytea not null
    )`);
    storage = new PostgresStorageAdapter("automerge_native_db", pool);
  });

  beforeEach(async () => {
    repos = [];
    await pool.query('truncate "doc_listing_db", "automerge_native_db"');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const repo of repos) await repo.shutdown();
    // Let the Repo's throttled saves settle before clearing the temporary tables.
    await new Promise((resolve) => setTimeout(resolve, 20));
    globalValues.automergeRepo = originalRepo;
  });

  afterAll(async () => {
    await orm?.close(true);
  });

  const makeRepo = () => {
    const repo = new Repo({ storage, saveDebounceRate: 0 });
    repos.push(repo);
    return repo;
  };

  const makeDocument = async (repo: Repo, missionId = 42) => {
    const handle = repo.create<Mission>(
      generateBlankMission({
        id: missionId,
        name: "Original mission",
        description: "Discarded historical content",
        folders: { folder: generateBlankFolder({ uuid: "folder", items: ["item"] }) },
      })
    );
    handle.change((mission) => {
      mission.name = "Current mission";
      mission.description = "";
      mission.folders.folder.visible = false;
    });
    handle.change((mission) => {
      mission.folders.folder.items.push("second-item");
    });
    await repo.flush();
    await storage.save([handle.documentId, "sync-state", "peer"], new Uint8Array([1]));
    const listing = { missionId, automergeUrl: handle.url };
    await pool.query(
      'insert into "doc_listing_db" ("mission_id", "automerge_url", "version") values ($1, $2, 7)',
      [missionId, handle.url]
    );
    return { handle, listing };
  };

  const migrate = async (repo: Repo, handle: DocHandle<Mission>, listing: AutomergeDocListing) => {
    globalValues.automergeRepo = repo;
    await Migration20261028000000.migrate(handle, {
      docListing: listing,
      orm,
    });
    if (!isValidAutomergeUrl(listing.automergeUrl)) throw new Error("Invalid migrated URL");
    return repo.find<Mission>(listing.automergeUrl);
  };

  it("is registered after the existing document migrations", () => {
    const index = AUTOMERGE_MIGRATIONS.indexOf(Migration20261028000000);
    expect(index).toBeGreaterThan(0);
    expect(AUTOMERGE_MIGRATIONS[index - 1]).toBe(Migration20261026000000);
  });

  it("runs after schema migrations and passes replacement handles to later migrations and release", async () => {
    const repo = makeRepo();
    const first = await makeDocument(repo);
    const second = await makeDocument(repo, 43);
    first.handle.change((mission) => {
      mission.evas.eva = generateBlankEVA({ uuid: "eva" });
      for (const field of ["sunEarthFromDate", "sunAzimuth", "earthAzimuth"] as const) {
        delete (mission.evas.eva as Partial<Eva>)[field];
      }
      mission.rexes.rex = generateBlankRex({ uuid: "rex", evaUuid: "eva" });
      for (const source of mission.rexes.rex.posSources) {
        delete (source as Partial<PosSource>).pathColor;
      }
      // Fields that later migrations remove or backfill, as they were before history compaction.
      (mission.rexes.rex as RexWithLegacyFields).description =
        "Previously supported execution notes";
      mission.rexes.rex.posEntries = [
        generateBlankPosEntry({ uuid: "pos-entry", location: { lat: -89.5, lng: 45 } }),
      ];
      const legacyPosEntry: Partial<PosEntry> = mission.rexes.rex.posEntries[0];
      delete legacyPosEntry.uncertaintyMeters;
      delete legacyPosEntry.color;
      mission.stations.station = generateBlankStation({ uuid: "station" });
      mission.pois.poi = generateBlankPoi({ uuid: "poi" });
      mission.presets.preset = generateBlankPreset({ uuid: "preset" });
      const entitiesWithOwnerId = [
        mission.evas.eva,
        mission.stations.station,
        mission.pois.poi,
        mission.rexes.rex,
        mission.presets.preset,
      ];
      for (const entity of entitiesWithOwnerId) Object.assign(entity, { ownerId: 1 });
    });
    for (const { handle } of [first, second]) {
      handle.change((mission) => {
        const legacy: Partial<Mission> & {
          planetRadius?: number;
          usingLGRSCoordinates?: boolean;
          gridRenderMode?: "server-file";
        } = mission;
        legacy.planetRadius = 1737400;
        legacy.usingLGRSCoordinates = false;
        legacy.gridRenderMode = "server-file";
        delete legacy.planet;
        delete legacy.earthGridLabelScheme;
        delete legacy.assets;
        delete legacy.missionRequestedBy;
      });
    }
    const listings = [first.listing, second.listing];
    const oldUrls = listings.map(({ automergeUrl }) => automergeUrl);
    const schemaMigrations = AUTOMERGE_MIGRATIONS.filter(
      ({ version }) =>
        version >= Migration20261022000000.version && version <= Migration20261125000000.version
    );
    expect(schemaMigrations).toEqual([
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
    ]);
    globalValues.automergeRepo = repo;

    await migrateDocuments(
      repo,
      listings,
      [
        ...schemaMigrations,
        {
          version: Migration20261125000000.version + 1,
          name: "edit-replacement",
          migrate: async (handle, { docListing }) => {
            expect(handle.url).toBe(docListing.automergeUrl);
            expect(oldUrls).not.toContain(handle.url);
            handle.change((mission) => {
              mission.description = "Edited after replacement";
            });
          },
        },
      ],
      orm
    );

    expect(Object.keys(repo.handles)).toEqual([]);
    const reader = makeRepo();
    // The replacement, assets, missionRequestedBy, grid backfill, planet initialization, and
    // later edit; the first mission also has REX description, position entry, and ownerId changes.
    for (const [listing, changes] of [
      [first.listing, 9],
      [second.listing, 6],
    ] as const) {
      const reloaded = await reader.find<Mission>(listing.automergeUrl as AutomergeUrl);
      expect(reloaded.doc().description).toBe("Edited after replacement");
      expect(reloaded.doc()).toMatchObject({
        planet: "moon",
        earthGridLabelScheme: "lunar-acc",
        assets: {},
        missionRequestedBy: "",
      });
      expect(reloaded.doc()).not.toHaveProperty("gridSystem");
      expect(Automerge.getHistory(reloaded.doc())).toHaveLength(changes);
    }
    const mission = (await reader.find<Mission>(first.listing.automergeUrl as AutomergeUrl)).doc();
    expect(mission.evas.eva.sunEarthFromDate).toBe(true);
    expect(mission.evas.eva.sunAzimuth).toBe(0);
    expect(mission.evas.eva.earthAzimuth).toBe(0);
    expect(mission.rexes.rex.posSources.map(({ pathColor }) => pathColor)).toEqual([
      "#ff0000",
      "#009CE0",
      "#68BC00",
    ]);
    expect(mission.rexes.rex).not.toHaveProperty("description");
    expect(mission.rexes.rex.posEntries?.[0]).toMatchObject({ uncertaintyMeters: 0, color: null });
    for (const entity of [
      mission.evas.eva,
      mission.stations.station,
      mission.pois.poi,
      mission.rexes.rex,
      mission.presets.preset,
    ]) {
      expect(entity).not.toHaveProperty("ownerId");
    }
    await vi.waitFor(async () => {
      expect(await storage.loadRange([first.handle.documentId])).toEqual([]);
      expect(await storage.loadRange([second.handle.documentId])).toEqual([]);
    });
  });

  it("persists REX description removal after history replacement has already been applied", async () => {
    const repo = makeRepo();
    const { handle, listing } = await makeDocument(repo);
    const replacement = await migrate(repo, handle, listing);
    const replacementUrl = listing.automergeUrl;
    replacement.change((mission) => {
      mission.evas.eva = generateBlankEVA({ uuid: "eva", description: "Keep EVA notes" });
      mission.rexes.rex = {
        ...generateBlankRex({ uuid: "rex", evaUuid: "eva", petValueAtStartStop: "+02:10:05" }),
        description: "Legacy execution notes",
      } as RexWithLegacyFields;
    });
    const expected = Automerge.toJS(replacement.doc());
    delete (expected.rexes.rex as RexWithLegacyFields).description;
    await repo.flush();
    globalValues.automergeRepo = repo;

    await migrateDocuments(repo, [listing], [Migration20261102000000], orm);

    expect(listing.automergeUrl).toBe(replacementUrl);
    expect(Object.keys(repo.handles)).toEqual([]);
    const reader = makeRepo();
    const reloaded = await reader.find<Mission>(listing.automergeUrl as AutomergeUrl);
    expect(Automerge.toJS(reloaded.doc())).toEqual(expected);
    expect(reloaded.doc().rexes.rex).not.toHaveProperty("description");
  });

  it("ordinary migrations preserve the document ID", async () => {
    const repo = makeRepo();
    const { handle, listing } = await makeDocument(repo);
    const oldUrl = handle.url;
    handle.change((mission) => {
      Object.assign(mission.folders.folder, { missionId: listing.missionId });
    });

    const result = await Migration20261015000000.migrate(handle, {
      docListing: listing,
      orm: null,
    });
    await repo.flush();

    expect(result).toBeUndefined();
    expect(handle.doc().folders.folder).not.toHaveProperty("missionId");
    expect(handle.url).toBe(oldUrl);
    expect(listing.automergeUrl).toBe(oldUrl);
    expect((await storage.loadRange([handle.documentId])).length).toBeGreaterThan(0);
    expect(
      (await pool.query('select * from "doc_listing_db" where "mission_id" = 42')).rows
    ).toEqual([{ mission_id: 42, automerge_url: oldUrl, version: 7 }]);
  });

  it("preserves current content, reloads with one change, and deletes only the old ID's rows", async () => {
    const repo = makeRepo();
    const { handle, listing } = await makeDocument(repo);
    const other = await makeDocument(repo, 43);
    const oldUrl = handle.url;
    const oldHistory = Automerge.topoHistoryTraversal(handle.doc());
    const expected = Automerge.toJS(handle.doc());
    expect(oldHistory).toHaveLength(3);

    const replacement = await migrate(repo, handle, listing);
    expect(replacement.url).not.toBe(oldUrl);
    expect(listing.automergeUrl).toBe(replacement.url);
    expect(repo.handles[handle.documentId]).toBeUndefined();
    expect(handle.isDeleted()).toBe(true);
    await vi.waitFor(async () => {
      expect(await storage.loadRange([handle.documentId])).toEqual([]);
    });
    expect((await storage.loadRange([other.handle.documentId])).length).toBeGreaterThan(0);
    expect(
      (await pool.query('select * from "doc_listing_db" where "mission_id" = 42')).rows
    ).toEqual([{ mission_id: 42, automerge_url: replacement.url, version: 8 }]);

    const reloadedRepo = makeRepo();
    const reloaded = await reloadedRepo.find<Mission>(replacement.url);
    expect(Automerge.toJS(reloaded.doc())).toEqual(expected);
    expect(Automerge.getHistory(reloaded.doc())).toHaveLength(1);
    expect(
      Automerge.topoHistoryTraversal(reloaded.doc()).some((head) => oldHistory.includes(head))
    ).toBe(false);
    reloaded.change((mission) => {
      mission.description = "New edit";
    });
    await reloadedRepo.flush();
    expect((await makeRepo().find<Mission>(replacement.url)).doc().description).toBe("New edit");

    // Neither pending save timers nor shutdown may recreate the deleted document.
    await repo.shutdown();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await storage.loadRange([handle.documentId])).toEqual([]);
  });

  it("can repeat a committed document after an interrupted migration run", async () => {
    const repo = makeRepo();
    const { handle, listing } = await makeDocument(repo);
    const first = await migrate(repo, handle, listing);
    const restartedRepo = makeRepo();
    const reloaded = await restartedRepo.find<Mission>(first.url);
    const expected = Automerge.toJS(reloaded.doc());
    const second = await migrate(restartedRepo, reloaded, listing);

    expect(Automerge.toJS(second.doc())).toEqual(expected);
    expect(Automerge.getHistory(second.doc())).toHaveLength(1);
    await vi.waitFor(async () => {
      expect(await storage.loadRange([handle.documentId])).toEqual([]);
      expect(await storage.loadRange([first.documentId])).toEqual([]);
    });
    expect(listing.automergeUrl).toBe(second.url);
  });

  it("keeps the replacement usable when background deletion fails", async () => {
    const repo = makeRepo();
    const { handle, listing } = await makeDocument(repo);
    const oldUrl = handle.url;
    const expected = Automerge.toJS(handle.doc());
    vi.spyOn(storage, "removeRange").mockRejectedValueOnce(new Error("Storage unavailable"));

    const replacement = await migrate(repo, handle, listing);

    expect(listing.automergeUrl).toBe(replacement.url);
    expect(replacement.url).not.toBe(oldUrl);
    expect(handle.isDeleted()).toBe(true);
    expect(
      (await pool.query('select * from "doc_listing_db" where "mission_id" = 42')).rows
    ).toEqual([{ mission_id: 42, automerge_url: replacement.url, version: 8 }]);
    expect((await storage.loadRange([handle.documentId])).length).toBeGreaterThan(0);
    const reloaded = await makeRepo().find<Mission>(replacement.url);
    expect(Automerge.toJS(reloaded.doc())).toEqual(expected);
    expect(Automerge.getHistory(reloaded.doc())).toHaveLength(1);
  });

  it("keeps the old listing and history when saving the replacement fails", async () => {
    const repo = makeRepo();
    const { handle, listing } = await makeDocument(repo);
    vi.spyOn(repo, "flush").mockRejectedValueOnce(new Error("Storage unavailable"));

    await expect(migrate(repo, handle, listing)).rejects.toThrow("Storage unavailable");

    expect(listing.automergeUrl).toBe(handle.url);
    expect((await storage.loadRange([handle.documentId])).length).toBeGreaterThan(0);
    expect(repo.handles[handle.documentId]).toBe(handle);
  });
});
