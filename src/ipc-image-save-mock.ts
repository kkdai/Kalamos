import type { AppError } from "./ipc";

interface MockParsedPath {
  rootType: "none" | "posix" | "drive" | "unc";
  rootKey: string;
  rootPrefix: string;
  segments: string[];
}

function encodeMarkdownPath(name: string): string {
  return name.replace(
    /[% ()<>]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );
}

function parseMockPath(raw: string): MockParsedPath {
  let s = raw;
  if (s.startsWith("\\\\?\\UNC\\")) s = `//${s.slice(8)}`;
  else if (s.startsWith("\\\\?\\")) s = s.slice(4);
  const norm = s.replace(/\\/g, "/");
  let rootType: MockParsedPath["rootType"] = "none";
  let rootKey = "";
  let rootPrefix = "";
  let tail = norm;
  const unc = /^\/\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(norm);
  const drive = /^([A-Za-z]):(?:\/(.*))?$/.exec(norm);
  if (unc) {
    rootType = "unc";
    rootKey = `//${unc[1].toLowerCase()}/${unc[2].toLowerCase()}`;
    rootPrefix = `//${unc[1]}/${unc[2]}`;
    tail = unc[3] ?? "";
  } else if (drive) {
    rootType = "drive";
    const letter = drive[1].toUpperCase();
    rootKey = `${letter}:`;
    rootPrefix = `${letter}:/`;
    tail = drive[2] ?? "";
  } else if (norm.startsWith("/")) {
    rootType = "posix";
    rootKey = "/";
    rootPrefix = "/";
    tail = norm.slice(1);
  }
  const segments: string[] = [];
  for (const seg of tail.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (segments.length > 0 && segments[segments.length - 1] !== "..") {
        segments.pop();
      } else if (rootType === "none") {
        segments.push("..");
      }
    } else {
      segments.push(seg);
    }
  }
  return { rootType, rootKey, rootPrefix, segments };
}

function formatMockParsedPath(p: MockParsedPath): string {
  const joined = p.segments.join("/");
  if (p.rootType === "none") return joined || ".";
  if (p.rootType === "posix") return `/${joined}`;
  if (p.rootType === "drive") return `${p.rootPrefix}${joined}`;
  return joined ? `${p.rootPrefix}/${joined}` : p.rootPrefix;
}

function mockExpandTilde(raw: string, homeDir: string): string {
  const trimmed = raw.trim();
  if (trimmed === "~") return homeDir;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    const rest = trimmed.slice(2);
    return rest ? `${homeDir}/${rest}` : homeDir;
  }
  return trimmed;
}

export function mockHasFileBlockingPath(
  absPath: string,
  hasFile: (path: string) => boolean,
): boolean {
  const parsed = parseMockPath(absPath);
  if (parsed.rootType === "none") return false;
  const full = formatMockParsedPath(parsed);
  if (hasFile(full)) return true;
  for (let i = parsed.segments.length - 1; i >= 1; i--) {
    const anc = formatMockParsedPath({
      ...parsed,
      segments: parsed.segments.slice(0, i),
    });
    if (hasFile(anc)) return true;
  }
  return false;
}

export function mockValidateImageSaveDir(
  raw: string,
  homeDir: string,
  hasFile: (path: string) => boolean,
  makeError: (kind: AppError["kind"], message: string) => AppError,
): void {
  if (raw.includes("\0")) {
    throw makeError(
      "InvalidPath",
      "Image save folder path must not contain a NUL character",
    );
  }
  const trimmed = raw.trim();
  if (!trimmed) return;
  const expanded = mockExpandTilde(trimmed, homeDir);
  const parsed = parseMockPath(expanded);
  if (
    parsed.rootType !== "none" &&
    mockHasFileBlockingPath(expanded, hasFile)
  ) {
    throw makeError(
      "InvalidPath",
      `Image save folder points to a file: ${trimmed}`,
    );
  }
}

export function mockResolveImageSaveDir(
  docDir: string,
  saveDirSetting: string,
  homeDir: string,
  makeError: (kind: AppError["kind"], message: string) => AppError,
): string {
  if (saveDirSetting.includes("\0")) {
    throw makeError(
      "InvalidPath",
      "Image save folder path must not contain a NUL character",
    );
  }
  const trimmed = saveDirSetting.trim();
  if (!trimmed) {
    const combined = `${docDir === "/" ? "" : docDir.replace(/\/+$/, "")}/assets`;
    return formatMockParsedPath(parseMockPath(combined));
  }
  const expanded = mockExpandTilde(trimmed, homeDir);
  const expParsed = parseMockPath(expanded);
  if (expParsed.rootType !== "none") {
    return formatMockParsedPath(expParsed);
  }
  const combined = `${docDir === "/" ? "" : docDir.replace(/\/+$/, "")}/${expanded}`;
  return formatMockParsedPath(parseMockPath(combined));
}

export function mockMarkdownImageLink(
  docDir: string,
  targetFile: string,
): string {
  const from = parseMockPath(docDir);
  const to = parseMockPath(targetFile);
  if (from.rootType === to.rootType && from.rootKey === to.rootKey) {
    const ignoreCase = from.rootType === "drive" || from.rootType === "unc";
    let common = 0;
    while (
      common < from.segments.length &&
      common < to.segments.length &&
      (ignoreCase
        ? from.segments[common].toLowerCase() ===
          to.segments[common].toLowerCase()
        : from.segments[common] === to.segments[common])
    ) {
      common++;
    }
    const up = Array(from.segments.length - common).fill("..");
    const down = to.segments.slice(common);
    const rel = [...up, ...down].join("/") || ".";
    return encodeMarkdownPath(rel);
  }
  return encodeMarkdownPath(formatMockParsedPath(to));
}
