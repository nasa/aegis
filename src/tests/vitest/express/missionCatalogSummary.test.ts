import { MikroORM } from "@mikro-orm/postgresql";
import config from "server/database/mikro-orm.config";
import { globalValues } from "server/express/global";
import { App_User_db, Doc_Listing_db } from "server/database/models/_allModels";
import AppUserFactory from "../fixtures/entityFactories/AppUserFactory";
import DocListingFactory from "../fixtures/entityFactories/DocListingFactory";
import supertest from "supertest";
import app from "server/express/restApi";
import { createMockAutomergeRepo } from "../helpers/mockAutomergeRepo";
import { seedMissionCatalog } from "../helpers/seedMissionCatalog";
import { serverLogger } from "utils/logging/serverLogger";

const archivedAt = 1_700_000_000_000;
let testAppUser: App_User_db;
let testAutomergeDocListings: Doc_Listing_db[];
let activeMissionId: number;
let archivedMissionId: number;
let unpermittedMissionId: number;
let sessionCookies: string[];

beforeAll(async () => {
  globalValues.orm = await MikroORM.init(config);
  const em = globalValues.orm.em.fork();

  testAutomergeDocListings = await new DocListingFactory(em)
    .each((record, index) => {
      record.automergeUrl = `automerge:VitestCatalogSummaryMission${index + 1}`;
    })
    .create(3);
  [activeMissionId, archivedMissionId, unpermittedMissionId] = testAutomergeDocListings.map(
    (listing) => listing.missionId
  );
  globalValues.automergeRepo = createMockAutomergeRepo([
    { id: activeMissionId, name: "Vitest Catalog Summary Mission 1", archivedAt: null },
    { id: archivedMissionId, name: "Vitest Catalog Summary Mission 2", archivedAt },
    { id: unpermittedMissionId, name: "Vitest Catalog Summary Mission 3", archivedAt: null },
  ]);
  await seedMissionCatalog(testAutomergeDocListings);

  testAppUser = await new AppUserFactory(em).createOne({
    username: "Vitest missionCatalogSummary",
    permissionList: [
      { missionId: activeMissionId, permissions: { edit: false, view: true } },
      { missionId: archivedMissionId, permissions: { edit: false, view: true } },
    ],
  });
  const loginRes = await supertest(app)
    .post("/api/v1/auth/login")
    .send({ username: testAppUser.username, password: "superSecretPassword" });
  expect(loginRes.statusCode).toBe(200);
  sessionCookies = [loginRes.header["set-cookie"][0], loginRes.header["set-cookie"][1]];
});

describe("GET /api/v1/missionCatalog/:missionId", () => {
  test("rejects a request without a session", async () => {
    const res = await supertest(app).get(`/api/v1/missionCatalog/${activeMissionId}`);
    expect(res.statusCode).toBe(401);
  });

  test("rejects and logs a mission the user cannot view", async () => {
    const apiRouteSpy = vi.spyOn(serverLogger, "apiRoute").mockImplementation(() => {});
    try {
      const res = await supertest(app)
        .get(`/api/v1/missionCatalog/${unpermittedMissionId}`)
        .set("Cookie", sessionCookies);
      expect(res.statusCode).toBe(401);
      expect(apiRouteSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          logId: "api-route:missionCatalog:GET:unauthorizedRequestMissingViewPermission",
          responseStatus: 401,
          appUsername: testAppUser.username,
          missionId: unpermittedMissionId,
        })
      );
    } finally {
      apiRouteSpy.mockRestore();
    }
  });

  test("rejects an invalid mission id", async () => {
    const res = await supertest(app)
      .get("/api/v1/missionCatalog/notANumber")
      .set("Cookie", sessionCookies);
    expect(res.statusCode).toBe(400);
  });

  test("returns archive status from the catalog without loading the mission document", async () => {
    const findDocument = vi.spyOn(globalValues.automergeRepo, "find");

    const archivedRes = await supertest(app)
      .get(`/api/v1/missionCatalog/${archivedMissionId}`)
      .set("Cookie", sessionCookies);
    expect(archivedRes.statusCode).toBe(200);
    expect(archivedRes.body.data).toMatchObject({
      id: archivedMissionId,
      name: "Vitest Catalog Summary Mission 2",
      archivedAt,
    });

    const activeRes = await supertest(app)
      .get(`/api/v1/missionCatalog/${activeMissionId}`)
      .set("Cookie", sessionCookies);
    expect(activeRes.statusCode).toBe(200);
    expect(activeRes.body.data).toMatchObject({ id: activeMissionId, archivedAt: null });

    expect(findDocument).not.toHaveBeenCalled();
  });
});

afterAll(async () => {
  const em = globalValues.orm.em.fork();
  for (const listing of testAutomergeDocListings) {
    await em.nativeDelete(Doc_Listing_db, { missionId: listing.missionId });
  }
  await em.nativeDelete(App_User_db, { id: testAppUser.id });

  await globalValues.orm.close();
  globalValues.orm = null;

  vi.restoreAllMocks();
});
