import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Customer } from "@/generated/prisma/client";
import { TransitionError } from "@/domain/state-machine";
import type { Permission } from "@/domain/permissions";
import { securityEvent, type Actor } from "../audit";
import { verifyWebhook } from "../crypto";
import { db } from "../db";
import { env, isProduction } from "../env";
import { AppError, forbidden, notFound, tooMany, unauthorised } from "../errors";
import { ProviderError } from "../integrations";
import { hit } from "../ratelimit";
import { resolveSession, type ClientInfo, type SessionUser } from "../services/auth";
import { resolveOnboarding } from "../services/onboarding";

/**
 * Who may call a route. There is no default: a route without one does not compile.
 * onboarding = a live onboarding session or a signed-in customer; staff-login = password passed, MFA pending.
 */
export type Access = "public" | "onboarding" | "customer" | "staff-login" | "staff" | "any-user" | "webhook" | { permission: Permission } | { anyOf: Permission[] };

export interface Ctx<B = unknown, Q = unknown> {
  req: Request; params: Record<string, string>; body: B; query: Q; client: ClientInfo; cookies: Record<string, string>;
  setCookie(name: string, value: string, o: { expires?: Date; maxAge?: number }): void;
  /** Present according to the route's access; the getters throw rather than return undefined. */
  user: SessionUser; customer: Customer; maybeCustomer: Customer | null; actor: Actor & { id: string };
}
export interface Route {
  method: "GET" | "POST" | "PATCH"; path: string; tag: string; summary: string; access: Access;
  body?: z.ZodType; query?: z.ZodType; multipart?: boolean;
  /** Requests per window, per client address and also per account when signed in. */
  limit?: [count: number, seconds: number];
  handler: (c: Ctx<never, never>) => Promise<unknown>;
}
type Spec<B extends z.ZodType, Q extends z.ZodType> = Omit<Route, "body" | "query" | "handler"> & { body?: B; query?: Q; handler: (c: Ctx<z.output<B>, z.output<Q>>) => Promise<unknown> };
export const route = <B extends z.ZodType = z.ZodUndefined, Q extends z.ZodType = z.ZodUndefined>(r: Spec<B, Q>): Route => r as unknown as Route;

export const COOKIES = { session: "pt_session", onboarding: "pt_onboarding", device: "pt_device", calculation: "pt_calc" } as const;
export const readCookies = (header: string | null): Record<string, string> =>
  Object.fromEntries((header ?? "").split(/;\s*/).filter(Boolean).map((p) => [p.slice(0, p.indexOf("=")), decodeURIComponent(p.slice(p.indexOf("=") + 1))]));

/** The address added by our own outermost proxy. Earlier entries in the header are supplied by the caller. */
export function clientIp(h: Headers): string {
  const chain = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return chain.at(-env.TRUSTED_PROXY_HOPS) ?? chain[0] ?? "unknown";
}

function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split("/");
  const b = path.split("/");
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith("{")) params[a[i].slice(1, -1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

/** Rejects cross-site writes. Browsers set Origin on every POST; the custom header cannot be sent cross-site without a CORS preflight, which we never allow. */
function assertSameOrigin(req: Request): void {
  const origin = req.headers.get("origin");
  if ((origin && origin !== new URL(env.APP_URL).origin && origin !== new URL(req.url).origin) || req.headers.get("x-paratus-client") !== "web") throw forbidden("This request was blocked for your security. Please refresh the page and try again.");
}

const MAX_JSON = 256 * 1024;

export function createDispatcher(routes: Route[]) {
  return async function dispatch(req: Request, path: string): Promise<Response> {
    const requestId = randomUUID();
    const setCookies: string[] = [];
    const respond = (status: number, body: unknown) => {
      const res = body instanceof Response ? body : Response.json(body ?? { ok: true }, { status });
      res.headers.set("cache-control", "no-store");
      res.headers.set("x-request-id", requestId);
      for (const c of setCookies) res.headers.append("set-cookie", c);
      return res;
    };
    try {
      const candidates = routes.map((r) => ({ r, params: match(r.path, path) })).filter((x) => x.params);
      if (!candidates.length) throw notFound("That address");
      // Prefer literal paths over parameters.
      const found = candidates.filter((x) => x.r.method === req.method).sort((x, y) => Object.keys(x.params!).length - Object.keys(y.params!).length)[0];
      if (!found) throw new AppError(405, "METHOD_NOT_ALLOWED", "That action is not available here.");
      const { r } = found;
      const cookies = readCookies(req.headers.get("cookie"));
      const setCookie: Ctx["setCookie"] = (name, value, o) => {
        setCookies.push([`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax", ...(env.APP_URL.startsWith("https://") ? ["Secure"] : []), ...(o.expires ? [`Expires=${o.expires.toUTCString()}`] : []), ...(o.maxAge !== undefined ? [`Max-Age=${o.maxAge}`] : [])].join("; "));
      };
      let deviceId = cookies[COOKIES.device];
      if (!/^[0-9a-f-]{36}$/.test(deviceId ?? "")) {
        deviceId = randomUUID();
        if (r.access !== "webhook") setCookie(COOKIES.device, deviceId, { maxAge: 400 * 86_400 });
      }
      const client: ClientInfo = { ip: clientIp(req.headers), userAgent: (req.headers.get("user-agent") ?? "").slice(0, 300), deviceId };

      const [count, seconds] = r.limit ?? (req.method === "GET" ? [300, 60] : [60, 60]);
      if (!(await hit(`${r.method}:${r.path}:${client.ip}`, count, seconds))) {
        await securityEvent("RATE_LIMITED", { ip: client.ip, subject: `${r.method} ${r.path}` });
        throw tooMany();
      }

      let raw: string | undefined;
      if (r.access === "webhook") {
        raw = await req.text();
        if (!verifyWebhook(raw, req.headers.get("x-paratus-signature"))) {
          await securityEvent("WEBHOOK_REJECTED", { ip: client.ip, subject: r.path });
          throw new AppError(401, "INVALID_SIGNATURE", "Invalid signature.");
        }
      } else if (req.method !== "GET") assertSameOrigin(req);

      // ── Authorisation ──
      const user = r.access === "public" || r.access === "webhook" ? null : await resolveSession(cookies[COOKIES.session]);
      let customer: Customer | null = null;
      const access = r.access;
      if (access === "customer" || access === "onboarding") {
        if (user?.kind === "CUSTOMER" && user.customerId) customer = await db.customer.findUnique({ where: { id: user.customerId } });
        else if (access === "onboarding") customer = await resolveOnboarding(cookies[COOKIES.onboarding]);
        if (!customer) throw unauthorised(access === "onboarding" ? "Your session has ended. Please use the link in your email or start again." : undefined);
      } else if (access === "any-user") {
        if (!user || (user.kind === "STAFF" && !user.mfaPassed)) throw unauthorised();
      } else if (access === "staff-login") {
        if (user?.kind !== "STAFF") throw unauthorised();
      } else if (access === "staff" || typeof access === "object") {
        if (user?.kind !== "STAFF" || !user.mfaPassed) throw unauthorised();
        const need = typeof access === "string" ? [] : "permission" in access ? [access.permission] : access.anyOf;
        if (need.length && !need.some((p) => user.permissions.has(p))) {
          await securityEvent("ACCESS_DENIED", { userId: user.id, ip: client.ip, subject: `${r.method} ${r.path}`, detail: { need } });
          throw forbidden();
        }
      }
      if (user && !(await hit(`${r.method}:${r.path}:u:${user.id}`, count, seconds))) throw tooMany();
      if (path === "/onboarding/personal-information") customer = await resolveOnboarding(cookies[COOKIES.onboarding]);

      // ── Validation ──
      let body: unknown;
      if (r.body && !r.multipart) {
        raw ??= Number(req.headers.get("content-length") ?? 0) > MAX_JSON ? "" : await req.text();
        if (raw.length > MAX_JSON) throw new AppError(413, "TOO_LARGE", "That request is too large.");
        let parsed: unknown;
        try { parsed = JSON.parse(raw || "{}"); } catch { throw new AppError(400, "INVALID_JSON", "The request could not be read."); }
        body = validate(r.body, parsed);
      }
      const query = r.query ? validate(r.query, Object.fromEntries(new URL(req.url).searchParams)) : undefined;

      const ctx = {
        req, params: found.params!, body, query, client, cookies, setCookie, maybeCustomer: customer,
        get user() { if (!user) throw unauthorised(); return user; },
        get customer() { if (!customer) throw unauthorised(); return customer; },
        get actor() { if (!user) throw unauthorised(); return { id: user.id, label: user.fullName, ip: client.ip }; },
      };
      return respond(200, await r.handler(ctx as never));
    } catch (e) {
      const err = toAppError(e, requestId);
      return respond(err.status, { error: { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}), requestId } });
    }
  };
}

function validate(schema: z.ZodType, value: unknown): unknown {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  const fields: Record<string, string> = {};
  for (const i of r.error.issues) fields[i.path.join(".") || "form"] ??= i.message;
  throw new AppError(400, "INVALID_REQUEST", "Please check the highlighted fields.", fields);
}

function toAppError(e: unknown, requestId: string): AppError {
  if (e instanceof AppError) return e;
  if (e instanceof TransitionError) return new AppError(409, "INVALID_TRANSITION", "That action is not available at this stage.");
  if (e instanceof ProviderError) return new AppError(503, "SERVICE_UNAVAILABLE", "One of our partner services is unavailable. Please try again shortly.");
  if ((e as { code?: string }).code === "P2023" || (e as { code?: string }).code === "P2025") return new AppError(404, "NOT_FOUND", "That record could not be found.");
  // Full detail stays in the server log, tied to the reference the user can quote.
  console.error(`[${requestId}]`, isProduction() ? (e as Error).name + ": " + (e as Error).message.slice(0, 300) : e);
  return new AppError(500, "INTERNAL_ERROR", "Something went wrong on our side. Please try again.");
}
