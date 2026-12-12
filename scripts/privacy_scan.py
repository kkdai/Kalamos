#!/usr/bin/env python3
"""Privacy / secret scanner for anything that leaves this machine via GitHub.

Usage:
  privacy_scan.py FILE [FILE ...]     scan files ("-" = stdin)
  privacy_scan.py --text "string"     scan a literal string
  privacy_scan.py --staged            scan `git diff --cached` (added lines only)
  privacy_scan.py --diff REV          scan added lines of `git diff REV...HEAD` (CI uses this)

Kalamos: this file is a vendored copy of the maintainer's local pre-commit
scanner so CI runs the same PATTERNS (tests/privacy-scan.test.mjs fails if the
two copies drift). Only the --diff mode, the CI handling and EXTRA_PATTERNS
below were added.

Exit 0 = clean, 1 = findings (printed with the match redacted), 2 = usage error.
Findings never echo the full secret, so this output is itself safe to show.
"""
import os
import re
import subprocess
import sys

PATTERNS = [
    ("private-key", r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    ("gcp-service-account", r'"type"\s*:\s*"service_account"|"private_key_id"\s*:'),
    ("google-api-key", r"AIza[0-9A-Za-z_\-]{35}"),
    ("google-oauth-token", r"ya29\.[0-9A-Za-z_\-]{20,}"),
    ("google-oauth-client-secret", r"GOCSPX-[0-9A-Za-z_\-]{20,}"),
    ("github-token", r"\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b"),
    ("aws-access-key", r"\b(AKIA|ASIA)[0-9A-Z]{16}\b"),
    ("slack-token", r"\bxox[abprs]-[0-9A-Za-z\-]{10,}"),
    ("openai/anthropic-key", r"\bsk-(ant-)?[A-Za-z0-9_\-]{20,}"),
    ("jwt", r"\beyJ[A-Za-z0-9_\-]{10,}\.eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}"),
    ("generic-secret-assignment",
     r"(?i)\b(api[_-]?key|secret|passwd|password|token|client[_-]?secret|channel[_-]?secret|access[_-]?token)\b"
     r"\s*[:=]\s*['\"]?(?!\$|<|\{\{|your|example|changeme|xxx|\*\*\*|placeholder|TODO|env\b|os\.|std::env|process\.env)"
     r"[A-Za-z0-9/+_\-\.]{12,}"),
    ("email", r"\b[A-Za-z0-9._%+\-]+@(?!example\.(com|org)|users\.noreply\.github\.com)[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b"),
    ("cloud-run-url", r"\bhttps?://[a-z0-9\-]+-[a-z0-9]{6,}-[a-z]{2,4}\.a\.run\.app\b|\bhttps?://[a-z0-9\-]+\.[a-z0-9\-]+\.run\.app\b"),
    ("gcp-project-number", r"\b(projects/|project[_ -]?(number|num|no)\W{0,3})\d{9,13}\b"),
    ("compute-sa-email", r"\b\d{9,13}-compute@developer\.gserviceaccount\.com\b"),
    ("private-ip", r"\b(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b"),
    ("local-home-path", r"/(Users|home)/[A-Za-z0-9._\-]+/"),
    ("dotenv-file-content", r"^\s*[A-Z][A-Z0-9_]{2,}=(?!\s*$)(?!\$|<|your|example|changeme)\S{12,}\s*$"),
]

# Kalamos additions (not in the local scanner): Windows home paths in fixtures.
EXTRA_PATTERNS = [
    ("windows-home-path", r"\b[A-Za-z]:[\\/]+Users[\\/]+[A-Za-z0-9._\-]+[\\/]"),
]

# Values that are specific to this machine/account. They are discovered at runtime and
# never written anywhere, so the deny-list itself does not leak.
def dynamic_denylist():
    vals = {}
    def run(cmd):
        try:
            return subprocess.run(cmd, capture_output=True, text=True, timeout=10).stdout.strip()
        except Exception:
            return ""
    proj = run(["gcloud", "config", "get-value", "project"])
    if proj and proj != "(unset)":
        vals["gcp-project-id"] = proj
    acct = run(["gcloud", "config", "get-value", "account"])
    if acct and acct != "(unset)":
        vals["gcloud-account"] = acct
    mail = run(["git", "config", "user.email"])
    if mail and "noreply" not in mail:
        vals["git-email"] = mail
    user = os.environ.get("USER")
    if user and len(user) >= 4:
        vals["local-username-path"] = f"/{user}/"
    for extra in os.environ.get("HERDR_PRIVATE_TERMS", "").split(","):
        if extra.strip():
            vals["custom-private-term"] = extra.strip()
    return vals


def redact(s):
    s = s.strip()
    if len(s) <= 6:
        return s[:1] + "***"
    return s[:3] + "***" + s[-2:]


ALLOW_MARK = "privacy-scan: allow"  # put on a line to skip it (PM review only)


def scan_text(name, text, deny):
    findings = []
    for lineno, line in enumerate(text.splitlines(), 1):
        if ALLOW_MARK in line:
            continue
        for label, pat in PATTERNS + EXTRA_PATTERNS:
            for m in re.finditer(pat, line, flags=re.M):
                findings.append((name, lineno, label, redact(m.group(0))))
        for label, val in deny.items():
            if val.lower() in line.lower():
                findings.append((name, lineno, label, redact(val)))
    return findings


def main(argv):
    if not argv:
        print(__doc__, file=sys.stderr)
        return 2
    # CI runners have their own USER / git identity: only the static rules apply.
    deny = {} if os.environ.get("CI") else dynamic_denylist()
    sources = []
    if argv[0] == "--text":
        sources.append(("<text>", " ".join(argv[1:])))
    elif argv[0] in ("--staged", "--diff"):
        if argv[0] == "--staged":
            cmd = ["git", "diff", "--cached", "-U0", "--no-color"]
        elif len(argv) == 2:
            cmd = ["git", "diff", "-U0", "--no-color", f"{argv[1]}...HEAD"]
        else:
            print(__doc__, file=sys.stderr)
            return 2
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode != 0:
            print(f"privacy-scan: git diff failed: {proc.stderr.strip()}", file=sys.stderr)
            return 2
        diff = proc.stdout
        added, cur = [], "<staged>"
        for l in diff.splitlines():
            if l.startswith("+++ b/"):
                cur = l[6:]
            elif l.startswith("+") and not l.startswith("+++"):
                added.append((cur, l[1:]))
        by_file = {}
        for f, l in added:
            by_file.setdefault(f, []).append(l)
        sources = [(f, "\n".join(ls)) for f, ls in by_file.items()]
    else:
        for p in argv:
            if p == "-":
                sources.append(("<stdin>", sys.stdin.read()))
            else:
                with open(p, encoding="utf-8", errors="replace") as fh:
                    sources.append((p, fh.read()))
    findings = []
    for name, text in sources:
        findings += scan_text(name, text, deny)
    if not findings:
        print("privacy-scan: clean")
        return 0
    print("privacy-scan: BLOCKED — remove these before publishing:")
    for name, lineno, label, snippet in findings:
        print(f"  {name}:{lineno}  [{label}]  {snippet}")
    print("Use placeholders like $GCP_PROJECT, $API_URL, <REDACTED>, or Secret Manager names instead.")
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
