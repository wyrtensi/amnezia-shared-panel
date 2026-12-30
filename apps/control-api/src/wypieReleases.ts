import { z } from "zod";
import {
  WYPIE_DEFAULT_REPO,
  WYPIE_FALLBACK_TAG,
  wypieReleaseSchema,
  type WypieRelease,
  type WypieReleaseAsset,
} from "@amnezia/contracts";
import { loadLocalWypieRelease } from "./wypieArtifacts.js";

/**
 * Resolves the latest WyPie binary release from the private GitHub repository
 * using a read-only bearer token (`WYPIE_GITHUB_TOKEN` or `GITHUB_TOKEN`),
 * caches it in memory with single-flight deduplication, and falls back
 * gracefully when the token is absent or GitHub is unreachable.
 */

const SUCCESS_TTL_MS = 6 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5_000;
const SUMS_TIMEOUT_MS = 3_000;
const MAX_RELEASE_BYTES = 512 * 1024;
const MAX_SUMS_BYTES = 16 * 1024;

const AMD64_TARBALL = "wypie-linux-amd64-musl.tar.gz";
const ARM64_TARBALL = "wypie-linux-arm64-musl.tar.gz";

const githubReleaseSchema = z.object({
  tag_name: z.string().min(1).max(64),
  html_url: z.url(),
  published_at: z.string().min(1).nullish(),
  assets: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        url: z.url(),
        browser_download_url: z.url(),
        size: z.int().nonnegative(),
      }),
    )
    .default([]),
});

const readBoundedText = async (response: Response, maxBytes: number): Promise<string> => {
  const lenRaw = response.headers.get("content-length");
  const len = lenRaw ? Number(lenRaw) : null;
  if (len !== null && Number.isFinite(len) && len > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("GitHub WyPie release response exceeded byte cap");
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error("GitHub WyPie release response exceeded byte cap");
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("GitHub WyPie release response exceeded byte cap");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
};

const parseSha256Sums = (body: string): Map<string, string> => {
  const sums = new Map<string, string>();
  for (const line of body.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?([^\s]+)\s*$/.exec(line.trim());
    if (match) {
      sums.set(match[2]!, match[1]!.toLowerCase());
    }
  }
  return sums;
};

export type WypieReleaseResolverOptions = {
  repository?: string;
  pinnedVersion?: string;
  githubToken?: string;
  artifactDir?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

export type WypieReleaseResolver = {
  get: () => Promise<WypieRelease>;
  refresh: () => Promise<WypieRelease>;
};

export const createWypieReleaseResolver = (
  options: WypieReleaseResolverOptions = {},
): WypieReleaseResolver => {
  const repository = options.repository?.trim() || WYPIE_DEFAULT_REPO;
  const pinnedTag = options.pinnedVersion?.trim() || undefined;
  const githubToken = options.githubToken?.trim() || undefined;
  const artifactDir = options.artifactDir?.trim() || undefined;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());

  const fallback = (): WypieRelease =>
    wypieReleaseSchema.parse({
      repository,
      tag: pinnedTag ?? WYPIE_FALLBACK_TAG,
      version: (pinnedTag ?? WYPIE_FALLBACK_TAG).replace(/^v/i, ""),
      htmlUrl: pinnedTag
        ? `https://github.com/${repository}/releases/tag/${encodeURIComponent(pinnedTag)}`
        : `https://github.com/${repository}/releases`,
      publishedAt: null,
      source: pinnedTag ? "pinned_env" : "fallback",
      isPrivate: true,
      assets: { amd64: null, arm64: null },
    });

  const localOrFallback = async (): Promise<WypieRelease> => {
    if (artifactDir) {
      const local = await loadLocalWypieRelease(artifactDir, repository, pinnedTag);
      if (local) return local;
    }
    return fallback();
  };

  let cached: { value: WypieRelease; expiresAt: number } | null = null;
  let inFlight: Promise<WypieRelease> | null = null;

  const fetchLatest = async (): Promise<WypieRelease> => {
    if (pinnedTag || !githubToken) {
      const value = await localOrFallback();
      cached = { value, expiresAt: now() + FAILURE_TTL_MS };
      return value;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const headers: Record<string, string> = {
        Accept: "application/vnd.github+json",
        "User-Agent": "amnezia-shared-panel",
        Authorization: `Bearer ${githubToken}`,
      };

      const res = await fetchImpl(
        `https://api.github.com/repos/${repository}/releases/latest`,
        { headers, signal: controller.signal },
      );
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`GitHub releases/latest returned HTTP ${res.status}`);
      }
      const raw = await readBoundedText(res, MAX_RELEASE_BYTES);
      const release = githubReleaseSchema.parse(JSON.parse(raw));

      let sums = new Map<string, string>();
      const sumsAsset = release.assets.find((a) => a.name === "SHA256SUMS");
      if (sumsAsset) {
        const sumsController = new AbortController();
        const sumsTimer = setTimeout(() => sumsController.abort(), SUMS_TIMEOUT_MS);
        try {
          const sumsRes = await fetchImpl(sumsAsset.url, {
            headers: {
              Accept: "application/octet-stream",
              "User-Agent": "amnezia-shared-panel",
              Authorization: `Bearer ${githubToken}`,
            },
            signal: sumsController.signal,
          });
          if (sumsRes.ok) {
            const sumsBody = await readBoundedText(sumsRes, MAX_SUMS_BYTES);
            sums = parseSha256Sums(sumsBody);
          } else {
            await sumsRes.body?.cancel().catch(() => undefined);
          }
        } catch {
          // Non-fatal: installers fetch SHA256SUMS directly via asset API URL.
        } finally {
          clearTimeout(sumsTimer);
        }
      }

      const pickAsset = (name: string): WypieReleaseAsset | null => {
        const hit = release.assets.find((a) => a.name === name);
        return hit
          ? {
              name: hit.name,
              url: hit.url,
              size: hit.size,
              sha256: sums.get(hit.name) ?? null,
            }
          : null;
      };

      const parsed = wypieReleaseSchema.parse({
        repository,
        tag: release.tag_name,
        version: release.tag_name.replace(/^v/i, ""),
        htmlUrl: release.html_url,
        publishedAt: release.published_at ?? null,
        source: "github",
        isPrivate: true,
        assets: {
          amd64: pickAsset(AMD64_TARBALL),
          arm64: pickAsset(ARM64_TARBALL),
        },
      });
      cached = { value: parsed, expiresAt: now() + SUCCESS_TTL_MS };
      return parsed;
    } catch {
      const value = await localOrFallback();
      cached = { value, expiresAt: now() + FAILURE_TTL_MS };
      return value;
    } finally {
      clearTimeout(timer);
    }
  };

  const get = async (): Promise<WypieRelease> => {
    if (pinnedTag || !githubToken) {
      return localOrFallback();
    }
    if (cached && now() < cached.expiresAt) return cached.value;
    if (!inFlight) {
      inFlight = fetchLatest().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  };

  const refresh = async (): Promise<WypieRelease> => {
    cached = null;
    inFlight = null;
    return get();
  };

  return { get, refresh };
};
