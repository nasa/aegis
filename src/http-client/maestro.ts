import type {
  MaestroCreateDocRequest,
  MaestroCreateDocResponse,
} from "server/maestro/v2/types/clientTypesMaestro";
import type { MaestroVersionDebugInfo } from "server/maestro/v2/types/socketioMaestro";

/** Super-admin controls authenticated with the AEGIS session. */
async function maestroSocketRequest(socketId?: string): Promise<MaestroVersionDebugInfo> {
  const res = await fetch(
    `/api/v1/socket/maestroV2${socketId === undefined ? "" : "/disconnect"}`,
    {
      method: socketId === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json" },
      body: socketId === undefined ? undefined : JSON.stringify({ socketId }),
    }
  );
  if (!res.ok) {
    const error = await res.json();
    throw new Error(error.message || `Maestro request failed (${res.status})`);
  }
  return res.json();
}

export const getMaestroSocketStatus = (): Promise<MaestroVersionDebugInfo> =>
  maestroSocketRequest();

export const disconnectMaestroClient = (socketId: string): Promise<MaestroVersionDebugInfo> =>
  maestroSocketRequest(socketId);

/**
 * Maegistro v2
 * Creates a new Maestro document.
 * Injects the EMSS_TOKEN server-side so it is never exposed to the client.
 */
export async function maestroCreateDoc(
  request: MaestroCreateDocRequest
): Promise<MaestroCreateDocResponse> {
  try {
    const res = await fetch(`/api/v1/maestro/v2/doc/create`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    if (res.status === 409) {
      return {
        status: "error",
        message: "This mission ID is already linked to a Maestro document.",
      };
    }

    if (!res.ok) {
      let errorMessage = `${res.status} ${res.statusText}`;
      try {
        const errorBody = await res.json();
        if (errorBody?.error) errorMessage = errorBody.error;
        else if (errorBody?.message) errorMessage = errorBody.message;
      } catch {
        // response body is not JSON
      }
      return { status: "error", message: errorMessage };
    }

    const data = await res.json();
    return { status: "success", data };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Unknown error contacting Maestro server.",
    };
  }
}
