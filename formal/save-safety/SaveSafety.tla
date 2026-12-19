------------------------------ MODULE SaveSafety ------------------------------
(***************************************************************************)
(* One named tab, one file on disk.  Content is abstract: every distinct   *)
(* text is a number; None means the file does not exist.                 *)
(* Code map: see .claude/skills/save-safety-formal/SKILL.md                *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS
    MaxId,              \* number of distinct contents (bounds edits + external writes)
    AllowRaceInWrite,   \* TRUE: an external program may write between Rust's hash check and its rename
    AllowRecoveredStart,\* TRUE: the tab may start as a restored crash-recovery copy (#200)
    MutRecoveredNoBaseline, \* broken variant: restoreRecovery builds the tab with baseline null (pre-#200)
    MutNoExpectedHash,  \* broken variant: save_file_checked never compares expected_hash
    MutNoPreRenameRecheck, \* broken variant: save_file_checked skips pre-rename recheck (pre-#201)
    MutNoHistory,       \* broken variant: no snapshot before overwrite
    MutNoSavingGuard,   \* broken variant: checkTabExternalChange ignores tab.saving
    MutNoAutosaveGuard, \* broken variant: autosave ignores canAutosave and timers survive conflict
    MutNoDirtyRecheck   \* broken variant: autoReload skips the "user typed meanwhile" re-check

VARIABLES
    disk,       \* content id on disk, or None
    buf,        \* content id in the editor
    dirty,      \* editor has unsaved changes
    baseline,   \* tab.external.baseline.hash as a content id, Unk (null) or Stale (matches no file)
    status,     \* "synced" | "conflict" | "missing"
    hist,       \* set of content ids kept in version history
    recent,     \* TRUE while the newest history version is inside the autosave throttle window
    timer,      \* an autosave timer is armed
    sPh,        \* save in flight: "idle" | "inCheck" | "inWrite" | "inResult"
    sContent, sExp, sForce, sAuto, sRes,
    rl,         \* autoReload in flight (between stat and openFileSnapshot): "idle" | "pending"
    nextId,
    ext,        \* ghost: contents written by an external program
    extTouched, \* ghost: an external program changed disk since the tab last synced with it
    silent,     \* ghost: Kalamos overwrote unseen external content without the user choosing keep-mine
    lostExt,    \* ghost: Kalamos overwrote external content that is not in history
    autoBad,    \* ghost: an autosave write ran while status was not "synced"
    lostEdit    \* ghost: a reload replaced unsaved user text

vars == <<disk, buf, dirty, baseline, status, hist, recent, timer, sPh, sContent,
          sExp, sForce, sAuto, sRes, rl, nextId, ext, extTouched, silent,
          lostExt, autoBad, lostEdit>>

None == 100   \* the file does not exist / no expected hash
Unk  == 101   \* baseline is null (only reachable through MutRecoveredNoBaseline)
Stale == 102  \* recovery entry without a baseline hash: restoreRecovery uses an unmatchable hash

CanAutosave == MutNoAutosaveGuard \/ status = "synced"

Init ==
    /\ \/ \* ordinary open: buffer, disk and baseline agree
          /\ disk = 0 /\ buf = 0 /\ dirty = FALSE /\ baseline = 0 /\ timer = FALSE
          /\ nextId = 1 /\ ext = {}
       \/ \* restoreRecovery() (#200): named tab, dirty copy, timer armed at once. The baseline is
          \* the hash stored in the recovery entry (the disk file at crash time = content 0).
          \* The model arms the timer before the restore-time disk check: a superset of the real
          \* order (check first, then schedule), so the save-time hash check alone must be safe.
          /\ AllowRecoveredStart
          /\ buf = 1 /\ dirty = TRUE /\ timer = TRUE
          /\ \/ /\ ~MutRecoveredNoBaseline /\ baseline = 0
                /\ \/ disk = 0 /\ ext = {}   \* file untouched since the crash
                   \/ disk = 2 /\ ext = {2}   \* file changed by another program since the crash
             \/ /\ ~MutRecoveredNoBaseline /\ baseline = Stale /\ disk = 2 /\ ext = {2}
                \* entry written before #200 has no hash: only the changed-disk case is
                \* modeled; an unchanged disk also shows the banner (accepted false positive)
             \/ /\ MutRecoveredNoBaseline /\ baseline = Unk
                /\ \/ disk = 0 /\ ext = {}
                   \/ disk = 2 /\ ext = {2}
          /\ nextId = 3
    /\ status = "synced" /\ hist = {} /\ recent \in BOOLEAN
    /\ sPh = "idle" /\ sContent = 0 /\ sExp = None /\ sForce = FALSE
    /\ sAuto = FALSE /\ sRes = "saved" /\ rl = "idle"
    /\ extTouched = (disk # buf /\ disk # baseline /\ disk \in ext)
    /\ silent = FALSE /\ lostExt = FALSE /\ autoBad = FALSE /\ lostEdit = FALSE

(* ---------------- participants other than Kalamos ---------------- *)

ExtGate == AllowRaceInWrite \/ sPh # "inWrite"

ExtWrite ==
    /\ ExtGate /\ nextId <= MaxId
    /\ disk' = nextId /\ ext' = ext \cup {nextId} /\ nextId' = nextId + 1
    /\ extTouched' = TRUE
    /\ UNCHANGED <<buf, dirty, baseline, status, hist, recent, timer, sPh, sContent,
                   sExp, sForce, sAuto, sRes, rl, silent, lostExt, autoBad, lostEdit>>

ExtRevert ==   \* another program restores the content Kalamos last knew
    /\ ExtGate /\ baseline # Unk /\ baseline # Stale /\ disk # baseline
    /\ disk' = baseline /\ extTouched' = TRUE
    /\ UNCHANGED <<buf, dirty, baseline, status, hist, recent, timer, sPh, sContent,
                   sExp, sForce, sAuto, sRes, rl, nextId, ext, silent, lostExt,
                   autoBad, lostEdit>>

ExtDelete ==
    /\ ExtGate /\ disk # None
    /\ disk' = None /\ extTouched' = TRUE
    /\ UNCHANGED <<buf, dirty, baseline, status, hist, recent, timer, sPh, sContent,
                   sExp, sForce, sAuto, sRes, rl, nextId, ext, silent, lostExt,
                   autoBad, lostEdit>>

Tick ==   \* the history throttle window expires
    /\ recent /\ recent' = FALSE
    /\ UNCHANGED <<disk, buf, dirty, baseline, status, hist, timer, sPh, sContent,
                   sExp, sForce, sAuto, sRes, rl, nextId, ext, extTouched, silent,
                   lostExt, autoBad, lostEdit>>

UserEdit ==   \* typing, also while a save or reload is in flight
    /\ nextId <= MaxId
    /\ buf' = nextId /\ nextId' = nextId + 1 /\ dirty' = TRUE
    /\ timer' = CanAutosave   \* scheduleNamedAutosave on every change
    /\ UNCHANGED <<disk, baseline, status, hist, recent, sPh, sContent, sExp, sForce,
                   sAuto, sRes, rl, ext, extTouched, silent, lostExt, autoBad, lostEdit>>

(* ---------------- save: main.ts persistFileToPath -> Rust save_file_checked ---------------- *)

StartSave(force, auto) ==
    /\ sPh = "idle" /\ rl = "idle"
    /\ sPh' = "inCheck" /\ sContent' = buf /\ sForce' = force /\ sAuto' = auto
    \* main.ts: expectedHash = force ? null : baseline?.hash ?? null
    /\ sExp' = IF force \/ baseline = Unk \/ MutNoExpectedHash THEN None ELSE baseline
    /\ timer' = FALSE
    /\ UNCHANGED <<disk, buf, dirty, baseline, status, hist, recent, rl, nextId, ext,
                   extTouched, silent, lostExt, autoBad, lostEdit, sRes>>

ManualSave == StartSave(FALSE, FALSE)                      \* Cmd+S, switching tab, closing, quitting
KeepMine   == status # "synced" /\ StartSave(TRUE, FALSE)  \* banner: keep my version / save again
AutoSave   ==
    /\ timer /\ dirty /\ CanAutosave
    /\ StartSave(FALSE, TRUE)

RustCheck ==
    /\ sPh = "inCheck"
    /\ IF sExp = None
         THEN /\ sPh' = "inWrite" /\ UNCHANGED <<sRes>>
         ELSE IF disk = None
         THEN /\ sPh' = "inResult" /\ sRes' = "missing"
         ELSE IF disk # sExp
         THEN /\ sPh' = "inResult" /\ sRes' = "conflict"
         ELSE /\ sPh' = "inWrite" /\ UNCHANGED <<sRes>>
    /\ UNCHANGED <<disk, buf, dirty, baseline, status, hist, recent, timer, sContent,
                   sExp, sForce, sAuto, rl, nextId, ext, extTouched, silent, lostExt,
                   autoBad, lostEdit>>

RustWrite ==   \* prepare_temp_file + snapshot_before_save_in, then recheck_disk_before_rename + fs::rename (#201)
    /\ sPh = "inWrite"
    /\ IF sExp # None /\ ~MutNoPreRenameRecheck /\ disk = None
         THEN /\ sPh' = "inResult" /\ sRes' = "missing"
              /\ UNCHANGED <<disk, hist, recent, silent, lostExt, autoBad>>
         ELSE IF sExp # None /\ ~MutNoPreRenameRecheck /\ disk # sExp
         THEN /\ sPh' = "inResult" /\ sRes' = "conflict"
              /\ UNCHANGED <<disk, hist, recent, silent, lostExt, autoBad>>
         ELSE /\ LET snap == /\ ~MutNoHistory
                             /\ disk # None /\ disk # sContent /\ disk \notin hist
                             /\ ~(sAuto /\ recent)
                     hist2 == IF snap THEN hist \cup {disk} ELSE hist
                 IN /\ hist' = hist2
                    /\ recent' = IF snap THEN TRUE ELSE recent
                    /\ silent' = (silent \/ (disk \in ext /\ disk # baseline /\ ~sForce))
                    /\ lostExt' = (lostExt \/ (disk \in ext /\ disk # baseline /\ disk # sContent
                                                 /\ disk \notin hist2))
              /\ autoBad' = (autoBad \/ (sAuto /\ status # "synced"))
              /\ disk' = sContent /\ sRes' = "saved" /\ sPh' = "inResult"
    /\ UNCHANGED <<buf, dirty, baseline, status, timer, sContent, sExp, sForce, sAuto,
                   rl, nextId, ext, extTouched, lostEdit>>

ClientResult ==   \* applySaveFileResult + persistFileToPath tail
    /\ sPh = "inResult" /\ sPh' = "idle"
    /\ CASE sRes = "saved" ->
            /\ baseline' = sContent /\ status' = "synced" /\ extTouched' = (disk # sContent)
            /\ dirty' = (buf # sContent)
            /\ timer' = (buf # sContent /\ CanAutosave)
         [] sRes = "conflict" ->
            /\ status' = "conflict" /\ UNCHANGED <<baseline, dirty, extTouched>>
            /\ timer' = (MutNoAutosaveGuard /\ timer)
         [] OTHER ->
            /\ status' = "missing" /\ UNCHANGED <<baseline, dirty, extTouched>>
            /\ timer' = (MutNoAutosaveGuard /\ timer)
    /\ UNCHANGED <<disk, buf, hist, recent, sContent, sExp, sForce, sAuto, sRes, rl,
                   nextId, ext, silent, lostExt, autoBad, lostEdit>>

(* ---------------- disk check: checkTabExternalChange / evaluateDiskCheck ---------------- *)

CheckGate == (sPh = "idle" \/ MutNoSavingGuard) /\ rl = "idle"

CheckMissing ==
    /\ CheckGate /\ disk = None /\ status # "missing"
    /\ status' = "missing" /\ timer' = (MutNoAutosaveGuard /\ timer)
    /\ UNCHANGED <<disk, buf, dirty, baseline, hist, recent, sPh, sContent, sExp, sForce,
                   sAuto, sRes, rl, nextId, ext, extTouched, silent, lostExt, autoBad,
                   lostEdit>>

CheckSame ==   \* Case 1: disk equals editor text
    /\ CheckGate /\ disk # None /\ baseline # Unk /\ disk = buf
    /\ status' = "synced" /\ baseline' = disk /\ extTouched' = FALSE
    /\ dirty' = IF status # "synced" \/ dirty THEN FALSE ELSE dirty
    /\ timer' = IF status # "synced" \/ dirty THEN FALSE ELSE timer
    /\ UNCHANGED <<disk, buf, hist, recent, sPh, sContent, sExp, sForce, sAuto, sRes, rl,
                   nextId, ext, silent, lostExt, autoBad, lostEdit>>

CheckBaseline ==   \* Case 2: disk equals the last loaded/saved baseline
    /\ CheckGate /\ disk # None /\ baseline # Unk /\ disk # buf /\ disk = baseline
    /\ status' = "synced" /\ extTouched' = FALSE
    /\ timer' = IF status # "synced" /\ dirty THEN TRUE ELSE timer
    /\ UNCHANGED <<disk, buf, dirty, baseline, hist, recent, sPh, sContent, sExp, sForce,
                   sAuto, sRes, rl, nextId, ext, silent, lostExt, autoBad, lostEdit>>

CheckDiverged ==   \* Case 3
    /\ CheckGate /\ disk # None /\ baseline # Unk /\ disk # buf /\ disk # baseline
    /\ IF ~dirty
         THEN /\ rl' = "pending"
              /\ UNCHANGED <<status, timer>>
         ELSE /\ status' = "conflict" /\ timer' = (MutNoAutosaveGuard /\ timer)
              /\ UNCHANGED rl
    /\ UNCHANGED <<disk, buf, dirty, baseline, hist, recent, sPh, sContent, sExp, sForce,
                   sAuto, sRes, nextId, ext, extTouched, silent, lostExt, autoBad,
                   lostEdit>>

ApplyReload ==   \* openFileSnapshot returned
    /\ rl = "pending" /\ sPh = "idle" /\ rl' = "idle"
    /\ IF disk = None
         THEN /\ status' = "missing" /\ timer' = (MutNoAutosaveGuard /\ timer)
              /\ UNCHANGED <<buf, dirty, baseline, extTouched, lostEdit>>
         ELSE IF dirty /\ ~MutNoDirtyRecheck
         THEN /\ status' = "conflict" /\ timer' = (MutNoAutosaveGuard /\ timer)
              /\ UNCHANGED <<buf, dirty, baseline, extTouched, lostEdit>>
         ELSE /\ buf' = disk /\ baseline' = disk /\ dirty' = FALSE /\ status' = "synced"
              /\ extTouched' = FALSE /\ timer' = FALSE
              /\ lostEdit' = (lostEdit \/ dirty)
    /\ UNCHANGED <<disk, hist, recent, sPh, sContent, sExp, sForce, sAuto, sRes, nextId,
                   ext, silent, lostExt, autoBad>>

AbortReload ==   \* a save started meanwhile; main.ts returns without touching the tab
    /\ rl = "pending" /\ sPh # "idle" /\ rl' = "idle"
    /\ UNCHANGED <<disk, buf, dirty, baseline, status, hist, recent, timer, sPh, sContent,
                   sExp, sForce, sAuto, sRes, nextId, ext, extTouched, silent, lostExt,
                   autoBad, lostEdit>>

(* banner action "reload from disk" (discard my edits, explicit user choice) *)
UserReload ==
    /\ status # "synced" /\ disk # None /\ sPh = "idle" /\ rl = "idle"
    /\ buf' = disk /\ baseline' = disk /\ dirty' = FALSE /\ status' = "synced"
    /\ extTouched' = FALSE /\ timer' = FALSE
    /\ UNCHANGED <<disk, hist, recent, sPh, sContent, sExp, sForce, sAuto, sRes, rl,
                   nextId, ext, silent, lostExt, autoBad, lostEdit>>

Next ==
    \/ ExtWrite \/ ExtRevert \/ ExtDelete \/ Tick \/ UserEdit
    \/ ManualSave \/ KeepMine \/ AutoSave \/ RustCheck \/ RustWrite \/ ClientResult
    \/ CheckMissing \/ CheckSame \/ CheckBaseline \/ CheckDiverged
    \/ ApplyReload \/ AbortReload \/ UserReload

Spec == Init /\ [][Next]_vars

(* ---------------- properties ---------------- *)

\* P1: Kalamos writes over content it has not seen only when the user chose keep-mine.
NoSilentOverwrite == ~silent
\* P2: external content that gets overwritten is always already in history.
HistoryBeforeOverwrite == ~lostExt
\* P3: no autosave write while the tab shows a conflict or a missing file.
NoAutosaveWhileConflict == ~autoBad
\* P4: a reload never replaces unsaved typing.
NoLostUnsavedEdit == ~lostEdit
\* P5: a conflict or missing banner always has an external cause (own saves never trigger it).
NoSpuriousExternalChange == (status # "synced") => extTouched
=============================================================================
