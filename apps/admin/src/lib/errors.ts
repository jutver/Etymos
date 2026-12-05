import { t } from "./i18n";

export function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (
    typeof err === "object" &&
    err !== null &&
    "message" in err &&
    typeof (err as { message?: unknown }).message === "string"
  ) {
    return (err as { message: string }).message;
  }
  return "";
}

// Supabase/Postgres errors are already human-worded (e.g. RLS violations,
// constraint failures) and useful to an admin debugging data issues, so those
// pass through unchanged. Only browser-level network failures — which surface
// as an opaque "TypeError: Failed to fetch" — get rewritten into something a
// user can act on.
export function friendlyError(err: unknown): string {
  if (err instanceof TypeError && /fetch/i.test(err.message)) {
    return t("Couldn't reach the server. Check your connection and try again.");
  }
  const msg = extractErrorMessage(err).trim();
  if (msg.length > 0) {
    return msg;
  }
  return t("Something went wrong. Please try again.");
}
