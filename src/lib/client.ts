export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields: Record<string, string> = {}) { super(message); }
}
/** Calls our own API. The header marks the request as same-site, which the server requires for every change. */
export async function api<T = Record<string, unknown>>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { method, headers: { "x-paratus-client": "web", ...(body instanceof FormData || method === "GET" ? {} : { "content-type": "application/json" }) }, body: method === "GET" ? undefined : body instanceof FormData ? body : JSON.stringify(body ?? {}) });
  } catch {
    throw new ApiError(0, "OFFLINE", "We could not reach Paratus. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error?.code ?? "ERROR", data.error?.message ?? "Something went wrong. Please try again.", data.error?.fields);
  return data as T;
}
