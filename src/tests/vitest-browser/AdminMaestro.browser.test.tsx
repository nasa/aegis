import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { page } from "vitest/browser";
import MaestroV2 from "pages/admin/maestroV2";
import { disconnectMaestroClient, getMaestroSocketStatus } from "http-client/maestro";
import { createReactHarness, type ReactHarness } from "./map/helpers/reactBrowserHarness";
import type { MaestroVersionDebugInfo } from "server/maestro/v2/types/socketioMaestro";

vi.mock("http-client/login", () => ({
  isLoggedIn: vi.fn(async () => ({ status: "success", data: { isSuperAdmin: true } })),
}));
vi.mock("http-client/mission", () => ({
  getMissionHomepageItems: vi.fn(async () => ({
    status: "success",
    data: [{ id: 1, name: "Mission One" }],
  })),
}));
vi.mock("http-client/maestro", () => ({
  getMaestroSocketStatus: vi.fn(),
  disconnectMaestroClient: vi.fn(),
}));
vi.mock("utils/clientSocketHelpers", () => ({
  getClientSocket: vi.fn(),
  joinInspectorRoom: vi.fn(() => () => {}),
}));

const emptyStatus: MaestroVersionDebugInfo = {
  visitors: {},
  docListenerMissionIds: [],
  evaSubscriptions: {},
};
let harness: ReactHarness;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getMaestroSocketStatus).mockResolvedValue({
    ...emptyStatus,
    visitors: { 1: [{ socketId: "client-1", name: "Maestro Server", connectedAt: 0 }] },
  });
  harness = createReactHarness();
  harness.render(
    <MemoryRouter>
      <MaestroV2 />
    </MemoryRouter>
  );
});
afterEach(() => harness.unmount());

it("disconnects a listed client without connecting a monitor socket or entering an EMSS token", async () => {
  vi.mocked(disconnectMaestroClient).mockResolvedValue(emptyStatus);
  const disconnect = page.getByRole("button", {
    name: "Disconnect Maestro Server (client-1)",
    exact: true,
  });
  await expect.element(disconnect).toBeEnabled();
  await disconnect.click();
  await expect.element(page.getByText("No Maegistro v2 visitors connected.")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Disconnect Maestro client", exact: true }))
    .toBeDisabled();
  expect(disconnectMaestroClient).toHaveBeenCalledExactlyOnceWith("client-1");
});

it("shows disconnect errors and allows retrying", async () => {
  vi.mocked(disconnectMaestroClient).mockRejectedValueOnce(new Error("Connection unavailable"));
  const disconnect = page.getByRole("button", {
    name: "Disconnect Maestro Server (client-1)",
    exact: true,
  });
  await disconnect.click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Disconnecting Maestro client: Connection unavailable");
  await expect.element(disconnect).toBeEnabled();
  vi.mocked(disconnectMaestroClient).mockResolvedValue(emptyStatus);
  await disconnect.click();
  await expect.element(page.getByText("No Maegistro v2 visitors connected.")).toBeVisible();
});
