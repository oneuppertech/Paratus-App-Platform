import { z } from "zod";
import type { Route } from "./router";

const schemaOf = (s: z.ZodType) => { const { $schema: _, ...rest } = z.toJSONSchema(s, { io: "input", unrepresentable: "any" }) as Record<string, unknown>; return rest; };
const describeAccess = (a: Route["access"]) => (typeof a === "string" ? a : "permission" in a ? `staff with ${a.permission}` : `staff with any of ${a.anyOf.join(", ")}`);

/** Generated from the same definitions that enforce the API, so it cannot drift. */
export function buildOpenApi(routes: Route[]) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes) {
    const params = [...r.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
    const q = r.query ? (schemaOf(r.query) as { properties?: Record<string, unknown>; required?: string[] }) : null;
    (paths[r.path] ??= {})[r.method.toLowerCase()] = {
      tags: [r.tag], summary: r.summary, description: `Access: ${describeAccess(r.access)}.`,
      security: r.access === "public" ? [] : r.access === "webhook" ? [{ webhookSignature: [] }] : r.access === "onboarding" ? [{ onboardingCookie: [] }, { sessionCookie: [] }] : [{ sessionCookie: [] }],
      ...(params.length || q ? { parameters: [...params, ...Object.entries(q?.properties ?? {}).map(([name, schema]) => ({ name, in: "query", required: q?.required?.includes(name) ?? false, schema }))] } : {}),
      ...(r.multipart ? { requestBody: { required: true, content: { "multipart/form-data": { schema: { type: "object", required: ["file", "category"], properties: { file: { type: "string", format: "binary" }, category: { type: "string" } } } } } } } : r.body ? { requestBody: { required: true, content: { "application/json": { schema: schemaOf(r.body) } } } } : {}),
      responses: { 200: { description: "Success" }, ...Object.fromEntries([400, 401, 403, 404, 409, 429].map((s) => [s, { $ref: "#/components/responses/Error" }])) },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Paratus API", version: "1.0.0", description: "Writes from a browser need the header `x-paratus-client: web` and a same-origin request. The eligibility endpoints use naira and snake_case; fields ending in Kobo elsewhere are integer kobo, while amounts sent in requests are naira." },
    servers: [{ url: "/api/v1" }], paths,
    components: {
      securitySchemes: { sessionCookie: { type: "apiKey", in: "cookie", name: "pt_session" }, onboardingCookie: { type: "apiKey", in: "cookie", name: "pt_onboarding" }, webhookSignature: { type: "apiKey", in: "header", name: "x-paratus-signature", description: "t=<unix seconds>,v1=<HMAC-SHA256 of 't.body'>" } },
      responses: { Error: { description: "Error", content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, fields: { type: "object", additionalProperties: { type: "string" } }, requestId: { type: "string" } } } } } } } } },
    },
  };
}
