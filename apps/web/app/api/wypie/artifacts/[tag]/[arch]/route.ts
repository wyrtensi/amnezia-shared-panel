import type { NextRequest } from "next/server";

const WYPIE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?$/;

/**
 * Unauthenticated pass-through for private WyPie release artifacts served by
 * control-api. Requests are gated exclusively by the short-lived tag-scoped
 * HMAC-SHA256 `Authorization: Bearer <token>` verified by control-api, so
 * bridge/node hosts can download tarballs over `PANEL_PUBLIC_URL` without
 * holding a Cloudflare Access session or any GitHub credentials.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tag: string; arch: string }> },
) {
  const { tag, arch } = await context.params;
  if (
    !WYPIE_TAG_RE.test(tag) ||
    tag.includes("..") ||
    (arch !== "amd64" && arch !== "arm64")
  ) {
    return Response.json(
      { error: "INVALID_ARTIFACT_PARAMS", message: "Invalid WyPie tag or arch" },
      { status: 400 },
    );
  }

  const baseUrl = (process.env.CONTROL_API_URL ?? "http://127.0.0.1:3001").replace(
    /\/+$/,
    "",
  );
  const target = `${baseUrl}/api/wypie/artifacts/${encodeURIComponent(tag)}/${encodeURIComponent(arch)}`;
  const headers = new Headers();
  const auth = request.headers.get("authorization");
  if (auth) headers.set("authorization", auth);
  headers.set("accept", "application/gzip, application/octet-stream");

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: "GET",
      headers,
      redirect: "manual",
      cache: "no-store",
    });
  } catch {
    return Response.json(
      { error: "CONTROL_API_UNAVAILABLE", message: "Control API is unavailable" },
      { status: 503 },
    );
  }

  const outgoingHeaders = new Headers();
  for (const name of [
    "content-type",
    "content-length",
    "content-disposition",
    "x-content-sha256",
    "cache-control",
  ]) {
    const value = upstream.headers.get(name);
    if (value) outgoingHeaders.set(name, value);
  }
  outgoingHeaders.set("x-content-type-options", "nosniff");
  return new Response(upstream.body, {
    status: upstream.status,
    headers: outgoingHeaders,
  });
}
