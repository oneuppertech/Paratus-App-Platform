import { env } from "../env";
import { createDispatcher, type Route } from "./router";
import { adminRoutes } from "./routes/admin";
import { customerRoutes } from "./routes/customer";
import { publicRoutes, sandboxRoutes } from "./routes/public";
import { buildOpenApi } from "./openapi";

export const coreRoutes: Route[] = [
  ...publicRoutes, ...customerRoutes, ...adminRoutes,
  { method: "GET", path: "/openapi.json", tag: "Meta", summary: "This API's OpenAPI document", access: "public", handler: async () => buildOpenApi(coreRoutes) },
  { method: "GET", path: "/health", tag: "Meta", summary: "Liveness and database check", access: "public", limit: [600, 60], handler: async () => { await (await import("../db")).db.$queryRaw`SELECT 1`; return { status: "ok" }; } },
];
let live: ReturnType<typeof createDispatcher> | undefined;
export const dispatch = (req: Request, path: string): Promise<Response> => (live ??= createDispatcher(env.SANDBOX_TOOLS ? [...coreRoutes, ...sandboxRoutes] : coreRoutes))(req, path);
