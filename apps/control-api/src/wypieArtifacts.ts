import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  WYPIE_DEFAULT_REPO,
  wypieReleaseSchema,
  type WypieRelease,
  type WypieReleaseAsset,
} from "@amnezia/contracts";
import type { EncryptionKeyring } from "@amnezia/db";

const WYPIE_ARTIFACT_TAG_RE = /^v\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?$/;
const WYPIE_ARTIFACT_ARCHS = ["amd64", "arm64"] as const;
export type WypieArtifactArch = (typeof WYPIE_ARTIFACT_ARCHS)[number];

const SUBKEY_PURPOSE = "wypie-artifact-v1";
const DEFAULT_TOKEN_TTL_SEC = 300; // 5 minutes
const MAX_SUMS_BYTES = 16 * 1024;
const MAX_RELEASE_BYTES = 512 * 1024;
const MAX_TARBALL_BYTES = 16 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const GITHUB_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHED_ARTIFACTS = 8;

const tokenPayloadSchema = z.object({
  tag: z.string().regex(WYPIE_ARTIFACT_TAG_RE),
  exp: z.number().int().positive(),
});

const githubReleaseSchema = z.object({
  tag_name: z.string().min(1).max(64),
  html_url: z.url(),
  published_at: z.string().min(1).nullish(),
  assets: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        url: z.url(),
        size: z.int().nonnegative(),
      }),
    )
    .default([]),
});

export const isValidWypieTag = (tag: string): boolean =>
  WYPIE_ARTIFACT_TAG_RE.test(tag) &&
  !tag.includes("..") &&
  !tag.includes("/") &&
  !tag.includes("\\");

export const isValidWypieArch = (arch: string): arch is WypieArtifactArch =>
  arch === "amd64" || arch === "arm64";

export const tarballNameForArch = (arch: WypieArtifactArch): string =>
  `wypie-linux-${arch}-musl.tar.gz`;

export const parseSha256Sums = (body: string): Map<string, string> => {
  const sums = new Map<string, string>();
  for (const line of body.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?([^\s]+)\s*$/.exec(line.trim());
    if (match) {
      sums.set(match[2]!, match[1]!.toLowerCase());
    }
  }
  return sums;
};

const sha256Hex = (buf: Buffer): string =>
  createHash("sha256").update(buf).digest("hex");

const deriveArtifactSubkey = (masterKey: Buffer): Buffer =>
  createHmac("sha256", masterKey).update(SUBKEY_PURPOSE).digest();

/**
 * Mints a tag-scoped HMAC-SHA256 bearer token (`<keyVersion>.<payloadB64Url>.<sigB64Url>`)
 * valid for `ttlSec` seconds (default 5 minutes).
 */
export const mintWypieArtifactToken = (options: {
  tag: string;
  keyring: EncryptionKeyring;
  activeKeyVersion: number;
  ttlSec?: number;
  now?: () => number;
}): string => {
  if (!isValidWypieTag(options.tag)) {
    throw new Error(`Invalid WyPie artifact tag: ${options.tag}`);
  }
  const masterKey = options.keyring[options.activeKeyVersion];
  if (!masterKey) {
    throw new Error(`Active keyring version ${options.activeKeyVersion} not found`);
  }
  const nowSec = Math.floor((options.now ?? (() => Date.now()))() / 1000);
  const ttlSec = options.ttlSec ?? DEFAULT_TOKEN_TTL_SEC;
  const payload = Buffer.from(
    JSON.stringify({ tag: options.tag, exp: nowSec + ttlSec }),
    "utf8",
  ).toString("base64url");
  const signingInput = `${options.activeKeyVersion}.${payload}`;
  const sig = createHmac("sha256", deriveArtifactSubkey(masterKey))
    .update(signingInput)
    .digest("base64url");
  return `${signingInput}.${sig}`;
};

/**
 * Constant-time verification of a tag-scoped HMAC-SHA256 WyPie artifact bearer token.
 */
export const verifyWypieArtifactToken = (options: {
  token: string;
  expectedTag: string;
  keyring: EncryptionKeyring;
  now?: () => number;
}): boolean => {
  if (!isValidWypieTag(options.expectedTag)) return false;
  const parts = options.token.trim().split(".");
  if (parts.length !== 3) return false;
  const [verRaw, payloadB64, sigB64] = parts as [string, string, string];
  if (!/^\d+$/.test(verRaw) || !payloadB64 || !sigB64) return false;
  const keyVersion = Number(verRaw);
  const masterKey = options.keyring[keyVersion];
  if (!masterKey) return false;

  const expectedSig = createHmac("sha256", deriveArtifactSubkey(masterKey))
    .update(`${verRaw}.${payloadB64}`)
    .digest();
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, "base64url");
  } catch {
    return false;
  }
  if (
    providedSig.byteLength !== expectedSig.byteLength ||
    !timingSafeEqual(providedSig, expectedSig)
  ) {
    return false;
  }

  let parsedPayload: unknown;
  try {
    parsedPayload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return false;
  }
  const checked = tokenPayloadSchema.safeParse(parsedPayload);
  if (!checked.success) return false;
  if (checked.data.tag !== options.expectedTag) return false;
  const nowSec = Math.floor((options.now ?? (() => Date.now()))() / 1000);
  return checked.data.exp > nowSec;
};

const compareSemverDesc = (aTag: string, bTag: string): number => {
  const parse = (t: string) => {
    const clean = t.replace(/^v/i, "");
    const [core, pre] = clean.split("-", 2);
    const [maj = 0, min = 0, pat = 0] = (core ?? "").split(".").map(Number);
    return { maj, min, pat, pre: pre ?? null };
  };
  const a = parse(aTag);
  const b = parse(bTag);
  if (a.maj !== b.maj) return b.maj - a.maj;
  if (a.min !== b.min) return b.min - a.min;
  if (a.pat !== b.pat) return b.pat - a.pat;
  if (a.pre === b.pre) return 0;
  if (a.pre === null) return -1; // stable sorts ahead of prerelease
  if (b.pre === null) return 1;
  return b.pre.localeCompare(a.pre);
};

const resolveTagDirSafely = (artifactDir: string, tag: string): string | null => {
  if (!isValidWypieTag(tag)) return null;
  const root = path.resolve(artifactDir);
  const candidate = path.resolve(root, tag);
  const rel = path.relative(root, candidate);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.includes(path.sep)) {
    return null;
  }
  return candidate;
};

const readBoundedBuffer = async (
  response: Response,
  maxBytes: number,
): Promise<Buffer> => {
  const lenRaw = response.headers.get("content-length");
  const len = lenRaw ? Number(lenRaw) : null;
  if (len !== null && Number.isFinite(len) && len > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("WyPie artifact response exceeded byte cap");
  }
  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error("WyPie artifact response exceeded byte cap");
    }
    return buf;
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
        throw new Error("WyPie artifact response exceeded byte cap");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
};

export const loadLocalWypieRelease = async (
  artifactDir: string,
  repository: string,
  pinnedTag?: string,
): Promise<WypieRelease | null> => {
  const inspectTag = async (tag: string): Promise<WypieRelease | null> => {
    const tagDir = resolveTagDirSafely(artifactDir, tag);
    if (!tagDir) return null;
    let sumsRaw: string;
    try {
      const sStat = await stat(path.join(tagDir, "SHA256SUMS"));
      if (!sStat.isFile() || sStat.size > MAX_SUMS_BYTES) return null;
      sumsRaw = await readFile(path.join(tagDir, "SHA256SUMS"), "utf8");
    } catch {
      return null;
    }
    const sums = parseSha256Sums(sumsRaw);

    const inspectAsset = async (
      arch: WypieArtifactArch,
    ): Promise<WypieReleaseAsset | null> => {
      const name = tarballNameForArch(arch);
      const expectedSha = sums.get(name);
      if (!expectedSha) return null;
      try {
        const fStat = await stat(path.join(tagDir, name));
        if (!fStat.isFile() || fStat.size <= 0 || fStat.size > MAX_TARBALL_BYTES) {
          return null;
        }
        return {
          name,
          url: `https://github.com/${repository}/releases/tag/${encodeURIComponent(tag)}`,
          size: fStat.size,
          sha256: expectedSha,
        };
      } catch {
        return null;
      }
    };

    const [amd64, arm64] = await Promise.all([
      inspectAsset("amd64"),
      inspectAsset("arm64"),
    ]);
    if (!amd64 && !arm64) return null;
    return wypieReleaseSchema.parse({
      repository,
      tag,
      version: tag.replace(/^v/i, ""),
      htmlUrl: `https://github.com/${repository}/releases/tag/${encodeURIComponent(tag)}`,
      publishedAt: null,
      source: "local_dir",
      isPrivate: true,
      assets: { amd64, arm64 },
    });
  };

  if (pinnedTag) {
    return inspectTag(pinnedTag);
  }

  let entries: string[];
  try {
    entries = await readdir(artifactDir);
  } catch {
    return null;
  }
  const tags = entries.filter(isValidWypieTag).sort(compareSemverDesc);
  for (const tag of tags) {
    const release = await inspectTag(tag);
    if (release) return release;
  }
  return null;
};

export type LoadedWypieArtifact = {
  tag: string;
  arch: WypieArtifactArch;
  filename: string;
  bytes: Buffer;
  sha256: string;
  source: "local_dir" | "github";
};

export type WypieDownloadGrant = {
  downloadBaseUrl: string;
  downloadToken: string;
  sha256Amd64?: string;
  sha256Arm64?: string;
};

export type WypieArtifactServiceOptions = {
  keyring: EncryptionKeyring;
  activeKeyVersion: number;
  artifactDir?: string;
  artifactBaseUrl?: string;
  repository?: string;
  githubToken?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  tokenTtlSec?: number;
};

export type WypieArtifactService = {
  isAvailable: () => boolean;
  artifactBaseUrl: string | undefined;
  mintToken: (tag: string) => string;
  verifyToken: (token: string, expectedTag: string) => boolean;
  loadArtifact: (
    tag: string,
    arch: WypieArtifactArch,
  ) => Promise<LoadedWypieArtifact | null>;
  createDownloadGrant: (
    tag: string,
    release?: WypieRelease | null,
  ) => Promise<WypieDownloadGrant | null>;
};

export const createWypieArtifactService = (
  options: WypieArtifactServiceOptions,
): WypieArtifactService => {
  const artifactDir = options.artifactDir?.trim() || undefined;
  const rawBaseUrl = options.artifactBaseUrl?.trim() || undefined;
  const trimmedBaseUrl = rawBaseUrl ? rawBaseUrl.replace(/\/+$/, "") : undefined;
  const artifactBaseUrl =
    trimmedBaseUrl && /^https:\/\/[^\s"'<>]+$/i.test(trimmedBaseUrl)
      ? trimmedBaseUrl
      : undefined;
  const repository = options.repository?.trim() || WYPIE_DEFAULT_REPO;
  const githubToken = options.githubToken?.trim() || undefined;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  const tokenTtlSec = options.tokenTtlSec ?? DEFAULT_TOKEN_TTL_SEC;

  const cache = new Map<string, { artifact: LoadedWypieArtifact; expiresAt: number }>();

  const cacheSet = (key: string, artifact: LoadedWypieArtifact) => {
    if (cache.size >= MAX_CACHED_ARTIFACTS && !cache.has(key)) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }
    cache.set(key, { artifact, expiresAt: now() + GITHUB_CACHE_TTL_MS });
  };

  const loadFromLocalDir = async (
    tag: string,
    arch: WypieArtifactArch,
  ): Promise<LoadedWypieArtifact | null> => {
    if (!artifactDir) return null;
    const tagDir = resolveTagDirSafely(artifactDir, tag);
    if (!tagDir) return null;
    const filename = tarballNameForArch(arch);
    const sumsPath = path.join(tagDir, "SHA256SUMS");
    const filePath = path.join(tagDir, filename);

    let bytes: Buffer;
    try {
      const fStat = await stat(filePath);
      if (!fStat.isFile() || fStat.size <= 0 || fStat.size > MAX_TARBALL_BYTES) {
        return null;
      }
      bytes = await readFile(filePath);
    } catch {
      return null;
    }

    let sumsRaw: string;
    try {
      const sStat = await stat(sumsPath);
      if (!sStat.isFile() || sStat.size > MAX_SUMS_BYTES) return null;
      sumsRaw = await readFile(sumsPath, "utf8");
    } catch {
      return null;
    }
    const expectedSha = parseSha256Sums(sumsRaw).get(filename);
    if (!expectedSha) {
      throw new Error(`SHA256SUMS missing entry for ${filename} in ${tag}`);
    }

    const actualSha = sha256Hex(bytes);
    if (actualSha !== expectedSha) {
      throw new Error(
        `SHA-256 mismatch for local ${tag}/${filename} (expected ${expectedSha}, got ${actualSha})`,
      );
    }
    return { tag, arch, filename, bytes, sha256: actualSha, source: "local_dir" };
  };

  const fetchGithubReleaseSums = async (
    tag: string,
  ): Promise<{
    sums: Map<string, string>;
    assets: Map<string, { url: string; size: number }>;
  } | null> => {
    if (!githubToken) return null;
    const headers = {
      Accept: "application/vnd.github+json",
      "User-Agent": "amnezia-shared-panel",
      Authorization: `Bearer ${githubToken}`,
    };
    const res = await fetchImpl(
      `https://api.github.com/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`,
      { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
    );
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`GitHub release lookup for ${tag} failed with HTTP ${res.status}`);
    }
    const raw = (await readBoundedBuffer(res, MAX_RELEASE_BYTES)).toString("utf8");
    const release = githubReleaseSchema.parse(JSON.parse(raw));
    const assets = new Map<string, { url: string; size: number }>();
    for (const a of release.assets) {
      assets.set(a.name, { url: a.url, size: a.size });
    }
    const sumsAsset = assets.get("SHA256SUMS");
    if (!sumsAsset) {
      throw new Error(`GitHub release ${tag} is missing SHA256SUMS`);
    }
    const sumsRes = await fetchImpl(sumsAsset.url, {
      headers: {
        Accept: "application/octet-stream",
        "User-Agent": "amnezia-shared-panel",
        Authorization: `Bearer ${githubToken}`,
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!sumsRes.ok) {
      await sumsRes.body?.cancel().catch(() => undefined);
      throw new Error(`GitHub SHA256SUMS fetch for ${tag} failed with HTTP ${sumsRes.status}`);
    }
    const sumsText = (await readBoundedBuffer(sumsRes, MAX_SUMS_BYTES)).toString("utf8");
    return { sums: parseSha256Sums(sumsText), assets };
  };

  const loadFromGithub = async (
    tag: string,
    arch: WypieArtifactArch,
  ): Promise<LoadedWypieArtifact | null> => {
    if (!githubToken) return null;
    const cacheKey = `${tag}:${arch}`;
    const hit = cache.get(cacheKey);
    if (hit && now() < hit.expiresAt) return hit.artifact;

    const meta = await fetchGithubReleaseSums(tag);
    if (!meta) return null;
    const filename = tarballNameForArch(arch);
    const asset = meta.assets.get(filename);
    if (!asset) return null;
    const expectedSha = meta.sums.get(filename);
    if (!expectedSha) {
      throw new Error(`GitHub SHA256SUMS missing entry for ${filename} in ${tag}`);
    }

    const binRes = await fetchImpl(asset.url, {
      headers: {
        Accept: "application/octet-stream",
        "User-Agent": "amnezia-shared-panel",
        Authorization: `Bearer ${githubToken}`,
      },
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!binRes.ok) {
      await binRes.body?.cancel().catch(() => undefined);
      throw new Error(`GitHub asset fetch for ${tag}/${filename} failed with HTTP ${binRes.status}`);
    }
    const bytes = await readBoundedBuffer(binRes, MAX_TARBALL_BYTES);
    const actualSha = sha256Hex(bytes);
    if (actualSha !== expectedSha) {
      throw new Error(
        `SHA-256 mismatch for GitHub ${tag}/${filename} (expected ${expectedSha}, got ${actualSha})`,
      );
    }
    const artifact: LoadedWypieArtifact = {
      tag,
      arch,
      filename,
      bytes,
      sha256: actualSha,
      source: "github",
    };
    cacheSet(cacheKey, artifact);
    return artifact;
  };

  const loadArtifact = async (
    tag: string,
    arch: WypieArtifactArch,
  ): Promise<LoadedWypieArtifact | null> => {
    if (!isValidWypieTag(tag) || !isValidWypieArch(arch)) return null;
    const local = await loadFromLocalDir(tag, arch);
    if (local) return local;
    return loadFromGithub(tag, arch);
  };

  const isAvailable = (): boolean => Boolean(artifactDir || githubToken);

  const mintToken = (tag: string): string =>
    mintWypieArtifactToken({
      tag,
      keyring: options.keyring,
      activeKeyVersion: options.activeKeyVersion,
      ttlSec: tokenTtlSec,
      now,
    });

  const verifyToken = (token: string, expectedTag: string): boolean =>
    verifyWypieArtifactToken({
      token,
      expectedTag,
      keyring: options.keyring,
      now,
    });

  const createDownloadGrant = async (
    tag: string,
    release?: WypieRelease | null,
  ): Promise<WypieDownloadGrant | null> => {
    if (!artifactBaseUrl || !isAvailable() || !isValidWypieTag(tag)) return null;
    let sha256Amd64 = release?.tag === tag ? release.assets.amd64?.sha256 ?? undefined : undefined;
    let sha256Arm64 = release?.tag === tag ? release.assets.arm64?.sha256 ?? undefined : undefined;

    if (!sha256Amd64 && !sha256Arm64 && artifactDir) {
      const localRel = await loadLocalWypieRelease(artifactDir, repository, tag);
      sha256Amd64 = localRel?.assets.amd64?.sha256 ?? undefined;
      sha256Arm64 = localRel?.assets.arm64?.sha256 ?? undefined;
    }
    if (!sha256Amd64 && !sha256Arm64 && githubToken) {
      try {
        const meta = await fetchGithubReleaseSums(tag);
        if (meta) {
          sha256Amd64 = meta.sums.get(tarballNameForArch("amd64"));
          sha256Arm64 = meta.sums.get(tarballNameForArch("arm64"));
        }
      } catch {
        // Non-fatal: omit download grant when checksums cannot be resolved.
      }
    }
    if (!sha256Amd64 && !sha256Arm64) return null;

    return {
      downloadBaseUrl: `${artifactBaseUrl}/api/wypie/artifacts/${encodeURIComponent(tag)}`,
      downloadToken: mintToken(tag),
      ...(sha256Amd64 ? { sha256Amd64 } : {}),
      ...(sha256Arm64 ? { sha256Arm64 } : {}),
    };
  };

  return {
    isAvailable,
    artifactBaseUrl,
    mintToken,
    verifyToken,
    loadArtifact,
    createDownloadGrant,
  };
};
