import { NextResponse } from "next/server";
import { activePlayer, authenticateAccount, isAuthError } from "@/lib/auth";
import { rowToHerzie } from "@/lib/game-server";
import { isParseError, parseBody, registerHerzieSchema } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  const auth = await authenticateAccount(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, registerHerzieSchema);
  if (isParseError(body)) return body;

  const { name, appearance, friendCode } = body;

  const admin = createAdminClient();

  // Check if the account already has a herzie
  const playing = await activePlayer(admin, auth.accountId);

  if (playing) {
    // Already registered — return the existing herzie
    const { data: row } = await admin
      .from("herzies")
      .select("*")
      .eq("user_id", playing)
      .single();

    return NextResponse.json({ herzie: rowToHerzie(row!) });
  }

  // Check name uniqueness
  const { data: nameTaken } = await admin
    .from("herzies")
    .select("id")
    .ilike("name", name)
    .maybeSingle();

  if (nameTaken) {
    return NextResponse.json(
      { error: "Name is already taken" },
      { status: 409 },
    );
  }

  // Check friend code uniqueness
  const { data: codeTaken } = await admin
    .from("herzies")
    .select("id")
    .eq("friend_code", friendCode)
    .maybeSingle();

  if (codeTaken) {
    return NextResponse.json(
      { error: "Friend code collision" },
      { status: 409 },
    );
  }

  // An account's first herzie is keyed by the login's own id, as every herzie
  // was before accounts (00180). An account that has had a herzie before gets
  // a key of its own for the next one, so nothing the old one left behind is
  // taken for the new one's.
  const { data: account } = await admin
    .from("accounts")
    .select("account_id")
    .eq("account_id", auth.accountId)
    .maybeSingle();

  const { data: row, error } = await admin
    .from("herzies")
    .insert({
      user_id: account ? crypto.randomUUID() : auth.accountId,
      account_id: auth.accountId,
      name,
      appearance,
      friend_code: friendCode,
      // A new herzie starts in the tutorial (00178).
      tutorial: true,
    })
    .select("*")
    .single();

  if (error || !row) {
    return NextResponse.json(
      { error: "Failed to register herzie" },
      { status: 500 },
    );
  }

  return NextResponse.json({ herzie: rowToHerzie(row) }, { status: 201 });
}
