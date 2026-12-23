import { vi } from "vitest";
import type { page as browserPage } from "vitest/browser";
import { test as base, expect } from "./missionHarness";
import {
  disconnectAutomergeSocket,
  reconnectAutomergeSocket,
} from "client/automerge-network-adapter";
import type * as automergeNetworkAdapter from "client/automerge-network-adapter";
import { reconnectClientSocket } from "utils/clientSocketHelpers";
import type * as clientSocketHelpers from "utils/clientSocketHelpers";

// Both socket servers read the session once, from the handshake, so login reconnects both sockets
// and logout/rejected login pause the Automerge socket so logged-out tabs do not retry 401s.
vi.mock("utils/clientSocketHelpers", async (importOriginal) => ({
  ...(await importOriginal<typeof clientSocketHelpers>()),
  reconnectClientSocket: vi.fn(),
}));
vi.mock("client/automerge-network-adapter", async (importOriginal) => ({
  ...(await importOriginal<typeof automergeNetworkAdapter>()),
  reconnectAutomergeSocket: vi.fn(),
  disconnectAutomergeSocket: vi.fn(),
}));

const superAdmin = { id: 1, username: "root", isSuperAdmin: true } as AppUser;

/** The login response, set per test */
let loginResponse: () => Response;

const test = base.extend({
  requestHandlers: {
    "/api/v1/auth/isLoggedIn": () => Response.json({ status: "failure", message: "Not logged in" }),
    "/api/v1/auth/login": () => loginResponse(),
    "/api/v1/auth/logout": () => Response.json({ status: "success", data: true }),
    "/api/v1/missionHomepageItems": () => Response.json({ status: "success", data: [] }),
  },
});

const openLoggedOutHome = async (mission: BrowserMission, page: typeof browserPage) => {
  vi.mocked(reconnectClientSocket).mockClear();
  vi.mocked(reconnectAutomergeSocket).mockClear();
  vi.mocked(disconnectAutomergeSocket).mockClear();
  await mission.open({ path: "/", waitForReady: false });
  await expect.element(page.getByText("Login to AEGIS", { exact: true })).toBeVisible();
};

test("logging in reconnects both sockets and logging out pauses the Automerge socket", async ({
  page,
  mission,
}) => {
  loginResponse = () => Response.json({ status: "success", data: superAdmin });
  await openLoggedOutHome(mission, page);

  await page.getByRole("button", { name: "Login as Guest" }).click();
  await expect.element(page.getByRole("button", { name: "Logout" })).toBeVisible();
  expect(reconnectClientSocket).toHaveBeenCalledTimes(1);
  expect(reconnectAutomergeSocket).toHaveBeenCalledTimes(1);
  expect(disconnectAutomergeSocket).not.toHaveBeenCalled();

  await page.getByRole("button", { name: "Logout" }).click();
  await expect.element(page.getByText("Login to AEGIS", { exact: true })).toBeVisible();
  expect(reconnectClientSocket).toHaveBeenCalledTimes(2);
  expect(reconnectAutomergeSocket).toHaveBeenCalledTimes(1);
  expect(disconnectAutomergeSocket).toHaveBeenCalledTimes(1);
});

test("a rejected login reconnects Socket.IO and pauses Automerge because the server cleared the session", async ({
  page,
  mission,
}) => {
  loginResponse = () => Response.json({ status: "failure", message: "Invalid credentials" });
  await openLoggedOutHome(mission, page);

  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect.element(page.getByText("Invalid credentials", { exact: true })).toBeVisible();
  expect(reconnectClientSocket).toHaveBeenCalledTimes(1);
  expect(reconnectAutomergeSocket).not.toHaveBeenCalled();
  expect(disconnectAutomergeSocket).toHaveBeenCalledTimes(1);
});

test("a login server error leaves both sockets connected", async ({ page, mission }) => {
  loginResponse = () => Response.json({ message: "Database unavailable" }, { status: 500 });
  await openLoggedOutHome(mission, page);

  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect.element(page.getByText("Database unavailable", { exact: true })).toBeVisible();
  expect(reconnectClientSocket).not.toHaveBeenCalled();
  expect(reconnectAutomergeSocket).not.toHaveBeenCalled();
  expect(disconnectAutomergeSocket).not.toHaveBeenCalled();
});
