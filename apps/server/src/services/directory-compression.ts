import type { FastifyReply, FastifyRequest } from "fastify";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { contentEncoding } from "./static-compression.js";

const compress = promisify(gzip);

export async function gzipDirectoryJson(request: FastifyRequest, reply: FastifyReply, payload: unknown) {
  if (reply.statusCode !== 200 || reply.hasHeader("Content-Encoding") ||
      typeof payload !== "string" || !String(reply.getHeader("Content-Type")).startsWith("application/json"))
    return payload;

  if (Buffer.byteLength(payload) < 1024) return payload;
  const vary = String(reply.getHeader("Vary") ?? "");
  if (!vary.split(",").some((value) => ["accept-encoding", "*"].includes(value.trim().toLowerCase())))
    reply.header("Vary", vary ? vary + ", Accept-Encoding" : "Accept-Encoding");
  if (contentEncoding(request.headers["accept-encoding"], ["gzip"]) !== "gzip") return payload;

  const encoded = await compress(payload, { level: 4 });
  reply.header("Content-Encoding", "gzip").removeHeader("Content-Length");
  return encoded;
}
