import { clientFetchWithTimeout } from "utils/fetch-with-timeout";

/** A Newton route answers in well under a second; longer means Newton isn't answering. */
const NEWTON_REQUEST_TIMEOUT_MS = 20_000;

/** Poll intervals while a job is unfinished: 2, 4, 8, then every 10 s. */
export const NEWTON_POLL_BACKOFF_MS = [2_000, 4_000, 8_000, 10_000] as const;

export const newtonPollDelayMs = (attempt: number): number =>
  NEWTON_POLL_BACKOFF_MS[Math.min(Math.max(0, attempt), NEWTON_POLL_BACKOFF_MS.length - 1)];

export const isNewtonTraverseFinished = (result: Pick<NewtonTraverseResult, "status">): boolean =>
  result.status === "succeeded" || result.status === "failed" || result.status === "cancelled";

type LoadTestOptions = { serverURL?: string; cookies?: string };

async function errorMessage(response: globalThis.Response): Promise<string> {
  let message = `${response.status} ${response.statusText}`;
  try {
    const body = await response.json();
    if (body?.message) message = body.message;
  } catch {
    /* response body is not JSON */
  }
  return message;
}

const failedEntries = (
  count: number,
  message: string,
  httpStatus?: number
): NewtonEntryResponse<never>[] =>
  Array.from({ length: count }, () =>
    httpStatus ? { status: "error", message, httpStatus } : { status: "error", message }
  );

/** Why a request got no response: a timeout or a network error. */
function noResponseMessage(error: unknown): string {
  const name = (error as { name?: unknown })?.name;
  if (name === "AbortError") return `No response within ${NEWTON_REQUEST_TIMEOUT_MS / 1000} s`;
  return error instanceof Error ? error.message : String(error);
}

/**
 * Calls a batch route and returns one entry per item, in order. Never throws: an HTTP error,
 * no answer, or a malformed body gives every entry an error. Only an HTTP error has `httpStatus`.
 */
async function batch<T>(
  url: string,
  init: RequestInit,
  count: number
): Promise<NewtonEntryResponse<T>[]> {
  let response: globalThis.Response;
  try {
    response = await clientFetchWithTimeout(url, init, NEWTON_REQUEST_TIMEOUT_MS);
  } catch (error) {
    return failedEntries(count, noResponseMessage(error));
  }
  if (response.status !== 200) {
    return failedEntries(count, await errorMessage(response), response.status);
  }
  let body: WrappedResponse<NewtonEntryResponse<T>[]>;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (body?.status !== "success" || !Array.isArray(body.data) || body.data.length !== count) {
    return failedEntries(count, "Invalid Newton traverse batch response");
  }
  return body.data;
}

const cookieHeader = (options?: LoadTestOptions): Record<string, string> =>
  options?.cookies ? { Cookie: options.cookies } : {};

/**
 * Submits each request to Newton. Keep each entry's `traverseId` and poll it with
 * `getNewtonTraverses`; a repeated request comes back at once as `cached`.
 */
export function postNewtonTraverses(
  missionId: number,
  traverses: NewtonTraversePostData[],
  loadTestOptions?: LoadTestOptions
): Promise<NewtonTraverseSubmitResponse[]> {
  return batch(
    `${loadTestOptions?.serverURL ?? ""}/api/v1/newton/traverses?missionId=${missionId}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cookieHeader(loadTestOptions) },
      body: JSON.stringify({ traverses } satisfies NewtonTraverseBatchPostData),
    },
    traverses.length
  );
}

/** Newton's jobs by id. An entry with `httpStatus: 404` means the job is gone: post again. */
export function getNewtonTraverses(
  missionId: number,
  traverseIds: string[],
  { raw = false, ...loadTestOptions }: LoadTestOptions & { raw?: boolean } = {}
): Promise<NewtonTraverseResultResponse[]> {
  const query = new URLSearchParams({ missionId: String(missionId), ids: traverseIds.join(",") });
  if (raw) query.set("raw", "1");
  return batch(
    `${loadTestOptions.serverURL ?? ""}/api/v1/newton/traverses?${query.toString()}`,
    { method: "GET", headers: cookieHeader(loadTestOptions) },
    traverseIds.length
  );
}

/** Whether Newton has a slope map over the mission's area. */
export async function getNewtonCoverage(
  missionId: number
): Promise<WrappedResponse<NewtonCoverage>> {
  const response = await clientFetchWithTimeout(
    `/api/v1/newton/coverage?missionId=${missionId}`,
    undefined,
    NEWTON_REQUEST_TIMEOUT_MS
  );
  try {
    return (await response.json()) as WrappedResponse<NewtonCoverage>;
  } catch {
    return { status: "error", message: `${response.status} ${response.statusText}` };
  }
}
