import { authenticateAccount, isAuthError } from "@/lib/auth";
import { deleteHerzie } from "@/lib/herzies";
import { deleteHerzieSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** Deletes one of the account's herzies that isn't being played, its name
 * typed out to confirm. It can be restored for seven days. Answers with the
 * account's herzies as they are now. */
export async function POST(request: Request) {
  const auth = await authenticateAccount(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, deleteHerzieSchema);
  if (isParseError(body)) return body;

  return deleteHerzie(
    createAdminClient(),
    auth.accountId,
    body.id,
    body.confirmName,
  );
}
