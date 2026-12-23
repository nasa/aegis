import supertest from "supertest";
import app from "server/express/restApi";
import { MikroORM } from "@mikro-orm/postgresql";
import config from "server/database/mikro-orm.config";
import { globalValues } from "server/express/global";
import AppUserFactory from "../fixtures/entityFactories/AppUserFactory";
import { App_User_db } from "server/database/models/app_user.model";
import { isLoggedIn, logout } from "http-client/login";

let testAdmin: App_User_db;

let aegisSessionCookie: string = "";
let aegisSessionSigCookie: string = "";

beforeAll(async () => {
  // Initialize MikroORM and set it in globalValues
  globalValues.orm = await MikroORM.init(config);

  const em = globalValues.orm.em.fork();
  testAdmin = await new AppUserFactory(em).createOne({
    username: "VitestTestAdminForLogin",
    isAdmin: true,
  });
});

describe("Login functions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("isLoggedIn responds with failure when not logged in", async () => {
    const response = await supertest(app)
      .get("/api/v1/auth/isLoggedIn")
      .set("Cookie", [aegisSessionCookie, aegisSessionSigCookie]);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "failure",
      message: "Not Logged in",
      data: { user: null },
    });
  });
  it("Login possible using mock user", async () => {
    const response = await supertest(app)
      .post("/api/v1/auth/login")
      .send({ username: testAdmin.username, password: "superSecretPassword" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "success",
      message: "login successful",
      data: {
        id: testAdmin.id,
        username: testAdmin.username,
        isAdmin: true,
        isSuperAdmin: false,
        permissionList: [],
      },
    });
    aegisSessionCookie = response.header["set-cookie"][0];
    aegisSessionSigCookie = response.header["set-cookie"][1];
  });
  it("isLoggedIn responds with success when logged in", async () => {
    const response = await supertest(app)
      .get("/api/v1/auth/isLoggedIn")
      .set("Cookie", [aegisSessionCookie, aegisSessionSigCookie]);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "success",
      message: "Login checked",
      data: {
        id: testAdmin.id,
        username: testAdmin.username,
        isAdmin: true,
        isSuperAdmin: false,
        permissionList: [],
      },
    });
  });
  it("isLoggedIn returns updated database permissions and refreshes the session cookie", async () => {
    const em = globalValues.orm.em.fork();
    const updatedPermissions: Permission[] = [
      { missionId: 42, permissions: { view: true, edit: false } },
    ];
    await em.nativeUpdate(
      App_User_db,
      { id: testAdmin.id },
      { permissionList: updatedPermissions, isAdmin: false }
    );

    const response = await supertest(app)
      .get("/api/v1/auth/isLoggedIn")
      .set("Cookie", [aegisSessionCookie, aegisSessionSigCookie]);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "success",
      message: "Login checked",
      data: {
        id: testAdmin.id,
        username: testAdmin.username,
        isAdmin: false,
        isSuperAdmin: false,
        permissionList: updatedPermissions,
      },
    });
    expect(response.header["set-cookie"]).toBeDefined();
    aegisSessionCookie = response.header["set-cookie"][0];
    aegisSessionSigCookie = response.header["set-cookie"][1];
  });
  it("isLoggedIn clears the session and responds with failure when the user was deleted", async () => {
    const em = globalValues.orm.em.fork();
    const ephemeralUser = await new AppUserFactory(em).createOne({
      username: "VitestTestDeletedUserForLogin",
      isAdmin: false,
    });
    const loginRes = await supertest(app)
      .post("/api/v1/auth/login")
      .send({ username: ephemeralUser.username, password: "superSecretPassword" });
    expect(loginRes.body.status).toBe("success");
    const cookies = loginRes.header["set-cookie"];

    await em.nativeDelete(App_User_db, { id: ephemeralUser.id });

    const checkRes = await supertest(app)
      .get("/api/v1/auth/isLoggedIn")
      .set("Cookie", [cookies[0], cookies[1]]);
    expect(checkRes.status).toBe(200);
    expect(checkRes.body).toEqual({
      status: "failure",
      message: "Not Logged in",
      data: { user: null },
    });
    // cookie-session clears the session by expiring the cookie.
    expect(checkRes.header["set-cookie"]).toBeDefined();
  });
  it("Logout responds with success", async () => {
    const response = await supertest(app)
      .get("/api/v1/auth/logout")
      .set("Cookie", [aegisSessionCookie, aegisSessionSigCookie]);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "success",
      message: "Logged out",
      data: true,
    });
  });
  it("isLoggedIn() handles non-200 status with JSON error message", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      status: 401,
      json: vi.fn().mockResolvedValue({
        message: "mock-error",
      }),
    });

    const result = await isLoggedIn();

    expect(result).toEqual({
      status: "error",
      message: "mock-error",
    });
    expect(fetch).toHaveBeenCalledWith("/api/v1/auth/isLoggedIn");
  });
  it("logout() handles non-200 status with JSON error message", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      status: 401,
      json: vi.fn().mockResolvedValue({
        message: "mock-error",
      }),
    });

    const result = await logout();

    expect(result).toEqual({
      status: "error",
      message: "mock-error",
    });
    expect(fetch).toHaveBeenCalledWith("/api/v1/auth/logout");
  });
});

afterAll(async () => {
  //Cleanup our Database
  const em = globalValues.orm.em.fork();
  await em.nativeDelete(App_User_db, { id: testAdmin.id });

  // Closing the DB connection allows Vitest to exit successfully.
  await globalValues.orm.close();
  globalValues.orm = null;

  vi.restoreAllMocks();
});
