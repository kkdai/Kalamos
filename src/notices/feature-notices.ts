/**
 * #213: Generic one-time feature notice registry & startup migration planner.
 *
 * All feature notice IDs are defined in this single place (`FEATURE_NOTICE_IDS`).
 * `settings.seenNotices` records every notice ID already shown (or skipped on a
 * fresh install) so each notice runs at most once per user.
 */
import type { Settings } from "../ipc";

export const FEATURE_NOTICE_IDS = [
  "auto-pair-markdown",
  "image-save-dir-overrides-upload",
] as const;
export type FeatureNoticeId = (typeof FEATURE_NOTICE_IDS)[number];

/**
 * #253: True when both a custom pasted image folder (`imageSaveDir`) and
 * auto-upload on insert (`uploadOnInsert`) are configured — custom save folder
 * wins on paste/drop, so auto-upload is skipped while keeping the user's flag.
 */
export function hasImageSaveDirUploadConflict(
  settings: Pick<Settings, "imageSaveDir" | "uploadOnInsert">,
): boolean {
  return (
    Boolean((settings.imageSaveDir ?? "").trim()) &&
    Boolean(settings.uploadOnInsert)
  );
}

function isNoticeApplicable(id: FeatureNoticeId, settings: Settings): boolean {
  if (id === "image-save-dir-overrides-upload") {
    return hasImageSaveDirUploadConflict(settings);
  }
  return true;
}

/** Sanitizes an untrusted/legacy `seenNotices` value into deduplicated non-empty strings. */
export function sanitizeSeenNotices(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function mergeSeenNotices(
  existing: unknown,
  additions: readonly string[],
): string[] {
  return sanitizeSeenNotices([...sanitizeSeenNotices(existing), ...additions]);
}

/**
 * Matches `shouldShowWelcomeOnStartup`'s fresh-install detection: no existing
 * settings file on disk (`welcomeShown === false`) and no prior user state.
 */
export function isFreshInstallSettings(settings: Settings): boolean {
  return (
    settings.welcomeShown === false &&
    !(
      settings.recentFiles?.length ||
      settings.openTabs?.length ||
      settings.lastFolder
    )
  );
}

export interface FeatureNoticeMigrationPlan {
  /** Notice IDs to display to the user (empty on fresh install or when already seen). */
  noticesToShow: FeatureNoticeId[];
  /** Whether `autoPairMarkdown` should be migrated to `true` on this launch. */
  enableAutoPairMarkdown: boolean;
  /** Updated `seenNotices` list to persist immediately when shown or on fresh install. */
  nextSeenNotices: string[];
  /** Whether settings need to be persisted on startup. */
  shouldPersist: boolean;
}

export function planFeatureNoticeMigration(
  settings: Settings | null,
): FeatureNoticeMigrationPlan {
  const seen = settings ? sanitizeSeenNotices(settings.seenNotices) : [];
  const unseen = settings
    ? FEATURE_NOTICE_IDS.filter((id) => !seen.includes(id))
    : [];
  if (!settings || unseen.length === 0) {
    return {
      noticesToShow: [],
      enableAutoPairMarkdown: false,
      nextSeenNotices: seen,
      shouldPersist: false,
    };
  }
  const fresh = isFreshInstallSettings(settings);
  if (fresh) {
    return {
      noticesToShow: [],
      enableAutoPairMarkdown: false,
      nextSeenNotices: mergeSeenNotices(seen, FEATURE_NOTICE_IDS),
      shouldPersist: true,
    };
  }
  // Only show and mark seen one applicable notice per launch so a second
  // queued notice is never silently skipped without being displayed.
  const applicableUnseen = unseen.filter((id) =>
    isNoticeApplicable(id, settings),
  );
  if (applicableUnseen.length === 0) {
    return {
      noticesToShow: [],
      enableAutoPairMarkdown: false,
      nextSeenNotices: seen,
      shouldPersist: false,
    };
  }
  const toShow = applicableUnseen.slice(0, 1);
  return {
    noticesToShow: toShow,
    enableAutoPairMarkdown: toShow.includes("auto-pair-markdown"),
    nextSeenNotices: mergeSeenNotices(seen, toShow),
    shouldPersist: true,
  };
}
