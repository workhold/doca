import { Type } from "@sinclair/typebox";
import type { Actor } from "@core/modules/identity/passwords.js";
import type { DB } from "@db/index.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  createReleaseChecker,
  type ReleaseCheckOptions,
} from "../services/release-check.js";

export function registerReleaseCheck(
  api: FastifyInstance,
  db: DB,
  admin: (req: FastifyRequest) => Actor,
  options?: ReleaseCheckOptions,
) {
  const releaseCheck = createReleaseChecker(db, options);
  const path = "/api/v1/admin/release-check";
  const administration = {
    tags: ["Administration"],
    security: [{ session: [] }],
  };
  let running = false;
  let work: Promise<void> | undefined;
  function checkWhenDue() {
    if (running && !work)
      work = releaseCheck
        .check()
        .catch(() => api.log.warn("Doca release check state unavailable"))
        .finally(() => {
          work = undefined;
        });
  }

  api.get(
    path,
    {
      schema: {
        ...administration,
        summary: "Read server release check status",
      },
    },
    async (req) => {
      admin(req);
      return releaseCheck.status();
    },
  );
  api.put<{ Body: { enabled: boolean } }>(
    path,
    {
      schema: {
        ...administration,
        summary: "Enable or disable server release checks",
        body: Type.Object(
          { enabled: Type.Boolean() },
          { additionalProperties: false },
        ),
      },
    },
    async (req) => {
      admin(req);
      const settings = await releaseCheck.setEnabled(req.body.enabled);
      if (settings.enabled) checkWhenDue();
      return settings;
    },
  );

  if (!options) return;
  let timer: ReturnType<typeof setInterval> | undefined;
  api.addHook("onReady", async () => {
    running = true;
    checkWhenDue();
    timer = setInterval(checkWhenDue, 60_000);
    timer.unref();
  });
  api.addHook("preClose", async () => {
    running = false;
    clearInterval(timer);
    releaseCheck.cancel();
    await work;
  });
}
