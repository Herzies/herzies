import { authenticateAccount, isAuthError } from "@/lib/auth";
import { restoreHerzie } from "@/lib/herzies";
import { isParseError, parseBody, restoreHerzieSchema } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** Brings a deleted herzie back into a free slot, as it was and not being
 * played. Answers with the account's herzies as they are now. */
export async function POST(request: Request) {
  const auth = await authenticateAccount(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, restoreHerzieSchema);
  if (isParseError(body)) return body;

  return restoreHerzie(createAdminClient(), auth.accountId, body.id);
}
