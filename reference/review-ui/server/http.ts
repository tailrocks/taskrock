// What every response goes through: JSON answers, content negotiation (brotli, gzip, validators), request bodies, and the one error type a handler throws.
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { Asset } from "./data";

const gzipAsync = promisify(gzip);

export const MAX_PUT = 64 * 1024;
export const MAX_POST = 1024 * 1024;
export const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The q-value an Accept-Encoding header gives `coding`: its own entry, else `*`, else 0 when it is not listed. */
function qOf(header: string | null, coding: string): number {
  let star: number | null = null;
  for (const part of (header ?? "").split(",")) {
    const [name = "", ...params] = part.trim().toLowerCase().split(";");
    const n = name.trim();
    if (n !== coding && n !== "*") continue;
    const given = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const v = given ? Number(given.slice(2)) : 1;
    const value = Number.isFinite(v) ? v : 0;
    if (n === coding) return value;
    star = value;
  }
  return star ?? 0;
}
/** True when the Accept-Encoding header allows gzip: a listed `gzip` (or `*`) whose q-value is above zero. */
const acceptsGzip = (header: string | null): boolean => qOf(header, "gzip") > 0;
/** Brotli when the client takes it at least as gladly as gzip, else gzip, else the plain bytes. */
function pickEncoding(header: string | null): "br" | "gzip" | null {
  const br = qOf(header, "br");
  const gz = qOf(header, "gzip");
  return br > 0 && br >= gz ? "br" : gz > 0 ? "gzip" : null;
}

/** True when an If-None-Match header names this entity (weak or strong: the bytes behind both encodings are the same content). */
function etagMatches(header: string | null, etag: string): boolean {
  return (header ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === etag);
}

/** True when a Content-Type is JSON: the media type is exactly application/json (any case), with parameters such as a charset after it. */
export const isJson = (contentType: string | null): boolean => (contentType ?? "").split(";")[0]?.trim().toLowerCase() === "application/json";

export const json = (body: unknown, status = 200): Response => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export const fail = (status: number, error: string): Response => json({ error }, status);

export async function serve(a: Asset, req: Request, cache: "revalidate" | "immutable"): Promise<Response> {
  const enc = pickEncoding(req.headers.get("accept-encoding"));
  // A compressed body is a different byte string for the same content: its validator is weak.
  const headers: Record<string, string> = { "content-type": a.type, etag: enc ? `W/${a.etag}` : a.etag, "cache-control": cache === "immutable" ? "public, max-age=31536000, immutable" : "no-cache", vary: "accept-encoding" };
  if (etagMatches(req.headers.get("if-none-match"), a.etag)) return new Response(null, { status: 304, headers });
  if (enc) headers["content-encoding"] = enc;
  return new Response(req.method === "HEAD" ? null : enc ? await a.encoded(enc) : a.body, { headers });
}

/** API answers that are JSON and more than a kilobyte (the marks of a big review) go out gzipped when the client takes it. */
export async function compressJson(req: Request, res: Response): Promise<Response> {
  if (res.headers.has("content-encoding") || !(res.headers.get("content-type") ?? "").startsWith("application/json") || !acceptsGzip(req.headers.get("accept-encoding"))) return res;
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.byteLength < 1024) return new Response(body, { status: res.status, headers: res.headers });
  const headers = new Headers(res.headers);
  headers.set("content-encoding", "gzip");
  headers.set("vary", "accept-encoding");
  return new Response(await gzipAsync(body), { status: res.status, headers });
}

/** The body of a request as JSON, within `max` bytes. */
export async function readBody(req: Request, max: number): Promise<unknown> {
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (declared > max) throw new HttpError(413, "body too large");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.byteLength > max) throw new HttpError(413, "body too large");
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new HttpError(400, "invalid JSON");
    }
}


/** The id after `prefix` in a path: null when the path is not under it, undefined when it is not a valid encoding. */
export function idAfter(path: string, prefix: string): string | null | undefined {
  if (!path.startsWith(prefix)) return null;
  try {
    return decodeURIComponent(path.slice(prefix.length));
  } catch {
    return undefined;
  }
}

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
