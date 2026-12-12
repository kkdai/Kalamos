import path from "node:path";

/**
 * Path rules of the *target* platform, independent of the OS running the code.
 * Use this in any function that takes a `platform` argument (#175).
 */
export function pathFor(platform) {
  return platform === "win32" ? path.win32 : path.posix;
}
