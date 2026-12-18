import { NextResponse } from "next/server";
import {
  authenticateAccount,
  authenticateRequest,
  isAuthError,
} from "@/lib/auth";
import { rowToHerzie } from "@/lib/game-server";
import {
  deleteAccountSchema,
  isParseError,
  parseBody,
  updateMeSchema,
} from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("herzies")
    .select("*")
    .eq("user_id", auth.userId)
    .single();

  if (error || !data) {
    return NextResponse.json({ error: "Herzie not found" }, { status: 404 });
  }

  return NextResponse.json({ herzie: rowToHerzie(data) });
}

/** Update the caller's own settings — just "Share what you're listening to"
 * for now. */
export async function PATCH(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, updateMeSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("herzies")
    .update({ share_listening: body.shareListening })
    .eq("user_id", auth.userId)
    .select("*")
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: "Failed to save settings" },
      { status: 500 },
    );
  }
  if (!data) {
    return NextResponse.json({ error: "Herzie not found" }, { status: 404 });
  }

  return NextResponse.json({ herzie: rowToHerzie(data) });
}

/**
 * Give up the account: every herzie it has and all that's theirs, then the
 * login itself. At once and for good: nothing is kept to restore, and
 * nothing bought is handed on. One herzie is deleted at /api/herzies/delete.
 */
export async function DELETE(request: Request) {
  const auth = await authenticateAccount(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, deleteAccountSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const failed = NextResponse.json(
    { error: "Failed to delete account" },
    { status: 500 },
  );

  const { error } = await admin.rpc("delete_account", {
    p_account: auth.accountId,
  });
  if (error) return failed;

  // The login last: asked again after a failure here, the herzies are
  // already gone and this is all that's left to do.
  const { error: loginError } = await admin.auth.admin.deleteUser(
    auth.accountId,
  );
  if (loginError) return failed;

  return NextResponse.json({ ok: true });
}
