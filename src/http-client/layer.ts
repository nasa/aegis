import { showNotificationDialog } from "components/notificationDialog";

export async function getLayers(mission: number, uuid?: string): Promise<WrappedResponse<Layer[]>> {
  let params = `missionId=${mission}`;
  if (uuid) params += `&uuid=${uuid}`;

  const res = await fetch(`/api/v1/layer?${params}`);
  if (res.status !== 200) {
    let errorMessage = `${res.status} ${res.statusText}`;
    try {
      const errorBody = await res.json();
      if (errorBody?.message) errorMessage = errorBody.message;
    } catch {
      /* response body is not JSON */
    }
    return { status: "error", message: errorMessage };
  }
  const response: WrappedResponse<Layer[]> = await res.json();
  return response;
}

export async function upsertLayers(
  missionId: number,
  layers: Layer[]
): Promise<WrappedResponse<Layer[]>> {
  const requestBody: LayerUpsertRequest = { missionId, layers };
  const res = await fetch(`/api/v1/layer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(requestBody),
  });
  if (res.status !== 200) {
    let errorMessage = `${res.status} ${res.statusText}`;
    try {
      const errorBody = await res.json();
      if (errorBody?.message) errorMessage = errorBody.message;
    } catch {
      /* response body is not JSON */
    }
    showNotificationDialog({
      message: `Error saving layers to database. Please let the AEGIS developers know. Status ${errorMessage}`,
    });
    return { status: "error", message: errorMessage };
  }
  const response: WrappedResponse<Layer[]> = await res.json();
  return response;
}

export async function deleteLayers(
  missionId: number,
  layerUuids: string[]
): Promise<WrappedResponse<null>> {
  const requestBody: LayerDeleteRequest = { missionId, layerUuids };
  const res = await fetch(`/api/v1/layer`, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(requestBody),
  });
  if (res.status !== 200) {
    let errorMessage = `${res.status} ${res.statusText}`;
    try {
      const errorBody = await res.json();
      if (errorBody?.message) errorMessage = errorBody.message;
    } catch {
      /* response body is not JSON */
    }
    showNotificationDialog({
      message: `Error deleting layers from database. Please let the AEGIS developers know. Status ${errorMessage}`,
    });
    return { status: "error", message: errorMessage };
  }
  const response: WrappedResponse<null> = await res.json();
  return response;
}
