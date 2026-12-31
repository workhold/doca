import type { FastifyRequest } from "fastify";
import { tokenHash } from "@core/modules/identity/passwords.js";

// Only an opaque, login-specific dismissal marker crosses the API boundary.
// Session credentials and the database session identifier stay in the host.
const scopes = new WeakMap<FastifyRequest, string>();

export function markNoticeSession(req: FastifyRequest, token: string) {
  scopes.set(req, tokenHash("doca.hub.migration-notice.v1:" + token));
}

export function noticeScope(req: FastifyRequest) {
  return scopes.get(req);
}
