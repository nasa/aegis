declare global {
  interface BrowserDownload {
    filename: string;
    blob: Blob;
    text(): Promise<string>;
  }

  type BrowserRequestHandler = (url: URL, init: RequestInit) => Response | Promise<Response>;

  interface BrowserMission {
    id: number;
    name: string;
    ids: BehavioralMissionIds;
    open(options?: { path?: string; waitForReady?: boolean }): Promise<void>;
    openDashboard(): Promise<void>;
    navigate(path: string): Promise<void>;
    addMission(name: string): Promise<BrowserMission>;
    captureDownload(action: () => Promise<void>): Promise<BrowserDownload>;
    /** Delivers a server event to the handlers the pages attached to the shared default-namespace socket. */
    emitServerSocketEvent<Event extends keyof ServerToClientEvents>(
      event: Event,
      ...args: Parameters<ServerToClientEvents[Event]>
    ): Promise<void>;
    read(): Promise<Mission>;
    change(mutator: (mission: Mission) => void): Promise<void>;
  }

  interface BrowserMissionFixtures {
    page: import("vitest/browser").BrowserPage;
    scenario: BehavioralScenario;
    requestHandlers: Record<string, BrowserRequestHandler>;
    mission: BrowserMission;
  }
}

declare module "vitest/browser" {
  interface LocatorSelectors {
    getBySelector(selector: string): import("vitest/browser").Locator;
  }
}

export {};
