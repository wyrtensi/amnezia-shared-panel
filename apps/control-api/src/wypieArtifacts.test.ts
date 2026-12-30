import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { EncryptionKeyring } from "@amnezia/db";
import { buildApp } from "./app.js";
import type { ControlApiService } from "./service.js";
import { createWypieReleaseResolver } from "./wypieReleases.js";
import {
  createWypieArtifactService,
  loadLocalWypieRelease,
  mintWypieArtifactToken,
  parseSha256Sums,
  tarballNameForArch,
  verifyWypieArtifactToken,
} from "./wypieArtifacts.js";

const keyring: EncryptionKeyring = {
  1: Buffer.alloc(32, 0x11),
  2: Buffer.alloc(32, 0x22),
};

const sha256 = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");

function makeArtifactDir(
  releases: Record<string, Record<string, Buffer>>,
  corruptSums?: Record<string, string>,
): string {
  const dir = mkdtempSync(join(tmpdir(), "wypie-artifacts-test-"));
  for (const [tag, files] of Object.entries(releases)) {
    const tagDir = join(dir, tag);
    mkdirSync(tagDir, { recursive: true });
    const lines: string[] = [];
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(tagDir, name), content);
      lines.push(`${sha256(content)}  ${name}`);
    }
    writeFileSync(
      join(tagDir, "SHA256SUMS"),
      corruptSums?.[tag] ?? `${lines.join("\n")}\n`,
    );
  }
  return dir;
}

describe("wypieArtifacts HMAC tokens", () => {
  it("mints and verifies tag-scoped tokens across keyring versions", () => {
    let nowMs = 1_700_000_000_000;
    const now = () => nowMs;

    const tokenV1 = mintWypieArtifactToken({
      tag: "v1.0.1",
      keyring,
      activeKeyVersion: 1,
      ttlSec: 300,
      now,
    });
    const tokenV2 = mintWypieArtifactToken({
      tag: "v1.0.1",
      keyring,
      activeKeyVersion: 2,
      ttlSec: 300,
      now,
    });

    expect(
      verifyWypieArtifactToken({ token: tokenV1, expectedTag: "v1.0.1", keyring, now }),
    ).toBe(true);
    expect(
      verifyWypieArtifactToken({ token: tokenV2, expectedTag: "v1.0.1", keyring, now }),
    ).toBe(true);

    // Tag mismatch is rejected.
    expect(
      verifyWypieArtifactToken({ token: tokenV2, expectedTag: "v1.0.2", keyring, now }),
    ).toBe(false);

    // Tampered signature is rejected.
    const parts = tokenV2.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]!.slice(0, -2)}AA`;
    expect(
      verifyWypieArtifactToken({ token: tampered, expectedTag: "v1.0.1", keyring, now }),
    ).toBe(false);

    // Expired token is rejected.
    nowMs += 301_000;
    expect(
      verifyWypieArtifactToken({ token: tokenV2, expectedTag: "v1.0.1", keyring, now }),
    ).toBe(false);
  });
});

describe("wypieArtifacts local directory and release resolver", () => {
  it("parses SHA256SUMS lines with standard and binary-mode markers", () => {
    const h1 = "a".repeat(64);
    const h2 = "b".repeat(64);
    const parsed = parseSha256Sums(
      `${h1}  wypie-linux-amd64-musl.tar.gz\n${h2} *wypie-linux-arm64-musl.tar.gz\n`,
    );
    expect(parsed.get("wypie-linux-amd64-musl.tar.gz")).toBe(h1);
    expect(parsed.get("wypie-linux-arm64-musl.tar.gz")).toBe(h2);
  });

  it("loads newest semver tag from WYPIE_ARTIFACT_DIR and falls back cleanly without GitHub token", async () => {
    const amd64Old = Buffer.from("wypie-old-amd64");
    const amd64New = Buffer.from("wypie-new-amd64");
    const arm64New = Buffer.from("wypie-new-arm64");
    const dir = makeArtifactDir({
      "v1.0.0": { [tarballNameForArch("amd64")]: amd64Old },
      "v1.0.1": {
        [tarballNameForArch("amd64")]: amd64New,
        [tarballNameForArch("arm64")]: arm64New,
      },
    });
    try {
      const local = await loadLocalWypieRelease(dir, "wyrtensi/wypie");
      expect(local).not.toBeNull();
      expect(local?.tag).toBe("v1.0.1");
      expect(local?.source).toBe("local_dir");
      expect(local?.assets.amd64?.sha256).toBe(sha256(amd64New));
      expect(local?.assets.amd64?.size).toBe(amd64New.byteLength);
      expect(local?.assets.arm64?.sha256).toBe(sha256(arm64New));

      // Resolver without GitHub token picks local_dir without hitting the network.
      const fetchMock = vi.fn();
      const resolver = createWypieReleaseResolver({
        artifactDir: dir,
        fetchImpl: fetchMock as unknown as typeof fetch,
      });
      const resolved = await resolver.get();
      expect(resolved.source).toBe("local_dir");
      expect(resolved.tag).toBe("v1.0.1");
      expect(resolved.assets.amd64?.sha256).toBe(sha256(amd64New));
      expect(fetchMock).not.toHaveBeenCalled();

      // Resolver with GitHub token falls back to local_dir when GitHub fails.
      const failingFetch = vi.fn().mockRejectedValue(new Error("network down"));
      const fallbackResolver = createWypieReleaseResolver({
        artifactDir: dir,
        githubToken: "ghp_test_only_token",
        fetchImpl: failingFetch as unknown as typeof fetch,
      });
      const resolvedFallback = await fallbackResolver.get();
      expect(resolvedFallback.source).toBe("local_dir");
      expect(resolvedFallback.tag).toBe("v1.0.1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loads and verifies local artifacts, rejects traversal, and throws on SHA-256 mismatch", async () => {
    const payload = Buffer.from("gzip-wypie-amd64-bytes");
    const badTag = "v1.0.2";
    const dir = makeArtifactDir(
      {
        "v1.0.1": { [tarballNameForArch("amd64")]: payload },
        [badTag]: { [tarballNameForArch("amd64")]: Buffer.from("tampered") },
      },
      { [badTag]: `${"f".repeat(64)}  ${tarballNameForArch("amd64")}\n` },
    );
    try {
      const service = createWypieArtifactService({
        keyring,
        activeKeyVersion: 2,
        artifactDir: dir,
        artifactBaseUrl: "https://direct.example.test/",
      });
      expect(service.isAvailable()).toBe(true);
      const art = await service.loadArtifact("v1.0.1", "amd64");
      expect(art).not.toBeNull();
      expect(art?.sha256).toBe(sha256(payload));
      expect(art?.bytes.equals(payload)).toBe(true);
      expect(art?.source).toBe("local_dir");

      // Path traversal / invalid tag returns null safely.
      expect(await service.loadArtifact("../etc", "amd64")).toBeNull();

      // SHA-256 mismatch throws integrity error.
      await expect(service.loadArtifact(badTag, "amd64")).rejects.toThrow(/SHA-256 mismatch/);

      // Download grant mints token and strips trailing slash.
      const grant = await service.createDownloadGrant("v1.0.1");
      expect(grant).not.toBeNull();
      expect(grant?.downloadBaseUrl).toBe(
        "https://direct.example.test/api/wypie/artifacts/v1.0.1",
      );
      expect(grant?.sha256Amd64).toBe(sha256(payload));
      expect(service.verifyToken(grant!.downloadToken, "v1.0.1")).toBe(true);

      // Non-HTTPS base URL suppresses grant to prevent plaintext token transmission.
      const insecure = createWypieArtifactService({
        keyring,
        activeKeyVersion: 2,
        artifactDir: dir,
        artifactBaseUrl: "http://panel.local:3000",
      });
      expect(await insecure.createDownloadGrant("v1.0.1")).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("proxies and caches private GitHub release tarballs with SHA-256 verification", async () => {
    const tarball = Buffer.from("github-private-wypie-tarball");
    const expected = sha256(tarball);
    const urlOf = (input: RequestInfo | URL): string =>
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = urlOf(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer gh_private_test_token");
      if (url.includes("/releases/tags/v1.0.1")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              tag_name: "v1.0.1",
              html_url: "https://github.com/wyrtensi/wypie/releases/tag/v1.0.1",
              assets: [
                {
                  name: "wypie-linux-amd64-musl.tar.gz",
                  url: "https://api.github.com/repos/wyrtensi/wypie/releases/assets/101",
                  size: tarball.byteLength,
                },
                {
                  name: "SHA256SUMS",
                  url: "https://api.github.com/repos/wyrtensi/wypie/releases/assets/102",
                  size: 120,
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/assets/102")) {
        return Promise.resolve(
          new Response(`${expected}  wypie-linux-amd64-musl.tar.gz\n`, { status: 200 }),
        );
      }
      if (url.endsWith("/assets/101")) {
        return Promise.resolve(new Response(tarball, { status: 200 }));
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    });

    const service = createWypieArtifactService({
      keyring,
      activeKeyVersion: 1,
      githubToken: "gh_private_test_token",
      artifactBaseUrl: "https://direct.example.test",
      fetchImpl: fetchMock,
    });

    const first = await service.loadArtifact("v1.0.1", "amd64");
    expect(first?.source).toBe("github");
    expect(first?.sha256).toBe(expected);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Second call hits bounded in-memory cache.
    const second = await service.loadArtifact("v1.0.1", "amd64");
    expect(second?.sha256).toBe(expected);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("GET /api/wypie/artifacts/:tag/:arch Fastify endpoint", () => {
  const stubService = {
    resolveIdentity: vi.fn().mockRejectedValue(new Error("should not check admin identity")),
  } as unknown as ControlApiService;

  it("serves verified tarballs via HMAC bearer token without admin session and enforces tag/expiry/404", async () => {
    const payload = Buffer.from("verified-wypie-tarball-content");
    const dir = makeArtifactDir({
      "v1.0.1": { [tarballNameForArch("amd64")]: payload },
    });
    let nowMs = 1_700_000_000_000;
    const wypieArtifacts = createWypieArtifactService({
      keyring,
      activeKeyVersion: 2,
      artifactDir: dir,
      artifactBaseUrl: "https://direct.example.test",
      now: () => nowMs,
    });
    const app = await buildApp({
      service: stubService,
      environment: "test",
      wypieArtifacts,
    });
    try {
      // Missing token -> 401 (never hits resolveIdentity).
      const noAuth = await app.inject({
        method: "GET",
        url: "/api/wypie/artifacts/v1.0.1/amd64",
      });
      expect(noAuth.statusCode).toBe(401);

      // Invalid arch -> 400.
      const badArch = await app.inject({
        method: "GET",
        url: "/api/wypie/artifacts/v1.0.1/mips",
      });
      expect(badArch.statusCode).toBe(400);

      // Valid token for v1.0.1 -> 200 with exact bytes & X-Content-SHA256.
      const tok = wypieArtifacts.mintToken("v1.0.1");
      const ok = await app.inject({
        method: "GET",
        url: "/api/wypie/artifacts/v1.0.1/amd64",
        headers: { authorization: `Bearer ${tok}` },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers["content-type"]).toContain("application/gzip");
      expect(ok.headers["x-content-sha256"]).toBe(sha256(payload));
      expect(ok.headers["cache-control"]).toBe("private, no-store");
      expect(ok.rawPayload.equals(payload)).toBe(true);

      // Missing arch -> 404.
      const missingArch = await app.inject({
        method: "GET",
        url: "/api/wypie/artifacts/v1.0.1/arm64",
        headers: { authorization: `Bearer ${tok}` },
      });
      expect(missingArch.statusCode).toBe(404);

      // Wrong tag token -> 401.
      const wrongTag = await app.inject({
        method: "GET",
        url: "/api/wypie/artifacts/v1.0.2/amd64",
        headers: { authorization: `Bearer ${tok}` },
      });
      expect(wrongTag.statusCode).toBe(401);

      // Expired token -> 401.
      nowMs += 305_000;
      const expired = await app.inject({
        method: "GET",
        url: "/api/wypie/artifacts/v1.0.1/amd64",
        headers: { authorization: `Bearer ${tok}` },
      });
      expect(expired.statusCode).toBe(401);

      // Admin identity was never invoked for artifact downloads.
      expect(stubService.resolveIdentity).not.toHaveBeenCalled();
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
