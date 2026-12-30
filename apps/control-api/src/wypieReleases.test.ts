import { describe, expect, it, vi } from "vitest";
import { createWypieReleaseResolver } from "./wypieReleases.js";

describe("createWypieReleaseResolver", () => {
  it("falls back safely when no githubToken is provided", async () => {
    const fetchImpl = vi.fn();
    const resolver = createWypieReleaseResolver({
      repository: "wyrtensi/wypie",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const rel = await resolver.get();
    expect(rel.repository).toBe("wyrtensi/wypie");
    expect(rel.isPrivate).toBe(true);
    expect(rel.source).toBe("fallback");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("uses Authorization header for private release JSON and SHA256SUMS asset API URL", async () => {
    const shaAmd64 = "a".repeat(64);
    const shaArm64 = "b".repeat(64);
    const calls: Array<{ url: string; auth: string | undefined; accept: string | undefined }> = [];
    const urlOf = (input: RequestInfo | URL): string =>
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = urlOf(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, auth: headers.Authorization, accept: headers.Accept });
      if (url.endsWith("/releases/latest")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              tag_name: "v1.0.0",
              html_url: "https://github.com/wyrtensi/wypie/releases/tag/v1.0.0",
              published_at: "2026-12-29T18:00:00Z",
              assets: [
                {
                  name: "wypie-linux-amd64-musl.tar.gz",
                  url: "https://api.github.com/repos/wyrtensi/wypie/releases/assets/101",
                  browser_download_url: "https://github.com/wyrtensi/wypie/releases/download/v1.0.0/wypie-linux-amd64-musl.tar.gz",
                  size: 123456,
                },
                {
                  name: "wypie-linux-arm64-musl.tar.gz",
                  url: "https://api.github.com/repos/wyrtensi/wypie/releases/assets/102",
                  browser_download_url: "https://github.com/wyrtensi/wypie/releases/download/v1.0.0/wypie-linux-arm64-musl.tar.gz",
                  size: 120000,
                },
                {
                  name: "SHA256SUMS",
                  url: "https://api.github.com/repos/wyrtensi/wypie/releases/assets/103",
                  browser_download_url: "https://github.com/wyrtensi/wypie/releases/download/v1.0.0/SHA256SUMS",
                  size: 200,
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/assets/103")) {
        return Promise.resolve(
          new Response(
            `${shaAmd64}  wypie-linux-amd64-musl.tar.gz\n${shaArm64}  wypie-linux-arm64-musl.tar.gz\n`,
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    });

    const resolver = createWypieReleaseResolver({
      repository: "wyrtensi/wypie",
      githubToken: "test-private-token",
      fetchImpl,
    });
    const rel = await resolver.get();
    expect(rel.source).toBe("github");
    expect(rel.isPrivate).toBe(true);
    expect(rel.tag).toBe("v1.0.0");
    expect(rel.assets.amd64?.sha256).toBe(shaAmd64);
    expect(rel.assets.amd64?.url).toContain("/releases/assets/101");
    expect(rel.assets.arm64?.sha256).toBe(shaArm64);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.auth).toBe("Bearer test-private-token");
    expect(calls[1]?.auth).toBe("Bearer test-private-token");
    expect(calls[1]?.accept).toBe("application/octet-stream");
  });
});
