/**
 * Which platform and build a desktop client runs, from the User-Agent its
 * HTTP client sends (`user_agent` in the desktop's api.rs).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface ClientInfo {
  version: string;
  os: string;
  /** Null when the client couldn't read it. */
  osVersion: string | null;
  arch: string;
}

const USER_AGENT =
  /^Herzies\/([0-9A-Za-z.+-]{1,32}) \(([a-z0-9_]{1,16})(?: ([0-9A-Za-z._-]{1,32}))?; ([a-z0-9_]{1,16})\)$/;

/** `Herzies/0.9.3 (macos 15.2.0; aarch64)`, or null for anything else (a
 * build from before the header sent none). Bounded, since it ends up in the
 * database. */
export function parseClient(userAgent: string | null): ClientInfo | null {
  const m = userAgent?.match(USER_AGENT);
  return m
    ? { version: m[1], os: m[2], osVersion: m[3] ?? null, arch: m[4] }
    : null;
}

/** Stores the caller's platform on its account (00195_client_platform.sql).
 * Never throws: knowing the platform is not worth failing a request over. */
export async function recordClient(
  admin: SupabaseClient,
  accountId: string,
  request: Request,
): Promise<void> {
  const client = parseClient(request.headers.get("user-agent"));
  if (!client) return;
  const { error } = await admin.rpc("record_client", {
    p_account: accountId,
    p_os: client.os,
    p_os_version: client.osVersion,
    p_arch: client.arch,
    p_version: client.version,
  });
  if (error) console.error("record_client failed:", error.message);
}
