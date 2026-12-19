import { authenticateAccount, isAuthError } from "@/lib/auth";
import { hatchHerzie, listHerzies } from "@/lib/herzies";
import { isParseError, parseBody, registerHerzieSchema } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** The account's herzies, for the Select herzie screen. */
export async function GET(request: Request) {
  const auth = await authenticateAccount(request);
  if (isAuthError(auth)) return auth;

  return listHerzies(createAdminClient(), auth.accountId);
}

/** Hatches another herzie into a free slot and makes it the one being
 * played. Answers with the new herzie. */
export async function POST(request: Request) {
  const auth = await authenticateAccount(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, registerHerzieSchema);
  if (isParseError(body)) return body;

  return hatchHerzie(createAdminClient(), auth.accountId, body);
}
