// Shared parser for rule exceptions. An exception is a comment on the
// offending line (or the line directly above it):
//
//   // rule-exception(<rule-id>): reason="why" expires=2027-03-01 approved-by="Maintainer Name"
//
// `approved-by` must be a human. Agents must NOT fill it in: leave it empty
// and report to the PM, and the check keeps failing until a maintainer
// writes their own name.

const EXCEPTION_RE = /rule-exception\(([\w-]+)\):\s*(.*)$/;
const AGENT_NAMES = /\b(claude|agent|bot|ai|assistant|copilot|codex|gemini)\b/i;

function field(text, name) {
  const quoted = new RegExp(`${name}="([^"]*)"`).exec(text);
  if (quoted) return quoted[1].trim();
  const bare = new RegExp(`${name}=([^\\s"]+)`).exec(text);
  return bare ? bare[1].trim() : "";
}

/**
 * Looks for an exception for `ruleId` on `lines[index]` or the line above.
 * Returns null when there is none, otherwise { valid, problem }.
 */
export function findException(lines, index, ruleId, today = new Date()) {
  for (const i of [index, index - 1]) {
    const m = EXCEPTION_RE.exec(lines[i] ?? "");
    if (!m || m[1] !== ruleId) continue;
    const reason = field(m[2], "reason");
    const expires = field(m[2], "expires");
    const approvedBy = field(m[2], "approved-by");
    if (!reason) return { valid: false, problem: "reason is empty" };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expires)) {
      return { valid: false, problem: "expires must be YYYY-MM-DD" };
    }
    if (new Date(`${expires}T23:59:59Z`) < today) {
      return { valid: false, problem: `exception expired on ${expires}` };
    }
    if (!approvedBy) {
      return {
        valid: false,
        problem:
          "approved-by is empty: a human maintainer must fill it in (agents must not)",
      };
    }
    if (AGENT_NAMES.test(approvedBy)) {
      return {
        valid: false,
        problem: `approved-by "${approvedBy}" is not a human maintainer`,
      };
    }
    return { valid: true, problem: "" };
  }
  return null;
}
