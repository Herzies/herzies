import type { HerzieList } from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateAccount, isAuthError } from "@/lib/auth";
import { hatchHerzie } from "@/lib/herzies";
import { isParseError, parseBody, registerHerzieSchema } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** The account's herzies and the slots it has opened (00182 herzies_json),
 * for the Select herzie screen. */
export async function GET(request: Request) {
  const auth = await authenticateAccount(request);
  if (isAuthError(auth)) return auth;

  const { data, error } = await createAdminClient().rpc("herzies_json", {
    p_account: auth.accountId,
  });
  if (error || !data) {
    return NextResponse.json(
      { error: "Failed to load herzies" },
      { status: 500 },
    );
  }
  return NextResponse.json(data as HerzieList);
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
