import { fork } from "node:child_process";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { OfficeReview } from "@core/workflows/office-publication.js";
import { fail } from "@core/shared/errors.js";
import { maxInput } from "../bootstrap/office-templates/archive.js";

type Result = { review: OfficeReview } | { reason: string };
function review(name: string, bytes: Buffer, signal: AbortSignal) {
  return new Promise<Result>((resolve, reject) => {
    const child = fork(
      new URL(
        "../bootstrap/office-templates/review-worker.ts",
        import.meta.url,
      ),
      [],
      {
        execArgv: ["--max-old-space-size=512", "--import", "tsx"],
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          HOME: process.env.HOME,
        },
        serialization: "advanced",
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      },
    );
    let result: Result | undefined;
    const stop = () => child.kill("SIGKILL");
    const timer = setTimeout(stop, 60000);
    signal.addEventListener("abort", stop, { once: true });
    child.once("message", (message: Result) => {
      result = message;
      stop();
    });
    child.once("error", stop);
    child.once("close", () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      if (result) resolve(result);
      else reject(new Error("Office review worker stopped"));
    });
    child.send({ name, bytes }, (error) => {
      if (error) stop();
    });
  });
}

export function registerOfficeReview(
  api: FastifyInstance,
  admin: (req: FastifyRequest) => unknown,
) {
  api.register(async (scope) => {
    let active = 0;
    scope.addContentTypeParser(
      "application/zip",
      { parseAs: "buffer", bodyLimit: maxInput },
      (_req, body, done) => done(null, body),
    );
    scope.post<{ Body: Buffer }>(
      "/api/v1/admin/office-templates/review",
      {
        bodyLimit: maxInput,
        onRequest: async (req) => {
          admin(req);
          if (req.headers["content-type"] !== "application/zip")
            fail(415, "Expected an Office archive");
          if (active >= 2) fail(429, "Office review busy");
        },
      },
      async (req, reply) => {
        admin(req);
        reply.header("Cache-Control", "private, no-store");
        const encoded = req.headers["x-doca-filename"];
        if (typeof encoded !== "string" || encoded.length > 1600)
          fail(400, "Invalid file name");
        let name: string;
        try {
          name = decodeURIComponent(encoded);
        } catch {
          fail(400, "Invalid file name");
        }
        if (
          !/^[^./~\\\x00-\x1f\x7f][^/\\\x00-\x1f\x7f]{0,139}\.(pptx|docx|xlsx)$/i.test(
            name,
          )
        )
          fail(400, "Expected DOCX, XLSX or PPTX");
        if (!Buffer.isBuffer(req.body) || !req.body.length)
          fail(400, "Empty Office archive");
        if (active >= 2) fail(429, "Office review busy");
        const controller = new AbortController();
        const cancel = () => controller.abort();
        reply.raw.once("close", cancel);
        active++;
        try {
          const result = await review(name, req.body, controller.signal).catch(
            () => fail(503, "Office review failed"),
          );
          if ("reason" in result)
            return reply.code(422).send({ reason: result.reason });
          return result.review;
        } finally {
          active--;
          reply.raw.off("close", cancel);
        }
      },
    );
  });
}
