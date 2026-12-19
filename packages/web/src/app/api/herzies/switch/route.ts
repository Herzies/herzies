import { authenticateAccount, isAuthError } from "@/lib/auth";
import { switchHerzie } from "@/lib/herzies";
import { isParseError, parseBody, switchHerzieSchema } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** Makes another of the account's herzies the one being played, on every
 * device. Answers with that herzie. */
export async function POST(request: Request) {
  const auth = await authenticateAccount(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, switchHerzieSchema);
  if (isParseError(body)) return body;

  return switchHerzie(createAdminClient(), auth.accountId, body.id);
}
