import type { HerzieList } from "@herzies/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { rowToHerzie } from "./game-server";

/** Why create_herzie or switch_herzie (00192), delete_herzie or
 * restore_herzie (00194) said no, as the app shows it. "Friend code" is
 * matched by the app, which then tries another code. */
const REFUSALS: Record<string, { status: number; error: string }> = {
  "no-slot": { status: 409, error: "No free herzie slot" },
  "too-many-new": {
    status: 429,
    error: "You've hatched as many herzies as you can this week",
  },
  "name-taken": { status: 409, error: "Name is already taken" },
  "code-taken": { status: 409, error: "Friend code collision" },
  "in-wilds": { status: 409, error: "Leave the Wilds first" },
  "not-found": { status: 404, error: "Herzie not found" },
  active: { status: 409, error: "Select another herzie first" },
  "wrong-name": { status: 400, error: "That isn't its name" },
  expired: { status: 410, error: "It's too late to restore this herzie" },
};

type HerzieRpc = { ok: boolean; reason?: string; id?: string };

/** The response for an RPC that failed or said no; null when it said yes.
 * `failed` is what to say when there's no better reason. */
function refused(
  rpc: { data: unknown; error: unknown },
  failed = "Failed to register herzie",
): NextResponse | null {
  const result = rpc.data as HerzieRpc | null;
  if (rpc.error || !result) {
    return NextResponse.json({ error: failed }, { status: 500 });
  }
  if (result.ok) return null;
  const reason = result.reason ?? "";
  const refusal = REFUSALS[reason];
  return NextResponse.json(
    { error: refusal?.error ?? failed, reason },
    { status: refusal?.status ?? 400 },
  );
}

/** The account's herzies, the slots it has opened and the deleted herzies
 * it can still restore (00194 herzies_json), for the Select herzie screen. */
export async function listHerzies(
  admin: SupabaseClient,
  accountId: string,
): Promise<NextResponse> {
  const { data, error } = await admin.rpc("herzies_json", {
    p_account: accountId,
  });
  if (error || !data) {
    return NextResponse.json(
      { error: "Failed to load herzies" },
      { status: 500 },
    );
  }
  return NextResponse.json(data as HerzieList);
}

/** The herzie with this `herzies.id`, as the app holds one. */
async function herzieResponse(
  admin: SupabaseClient,
  id: string,
  status: number,
): Promise<NextResponse> {
  const { data: row } = await admin
    .from("herzies")
    .select("*")
    .eq("id", id)
    .single();
  if (!row) {
    return NextResponse.json({ error: "Herzie not found" }, { status: 404 });
  }
  return NextResponse.json({ herzie: rowToHerzie(row) }, { status });
}

/** Hatches a herzie for the account and makes it the one being played. */
export async function hatchHerzie(
  admin: SupabaseClient,
  accountId: string,
  body: {
    name: string;
    appearance: Record<string, unknown>;
    friendCode: string;
  },
): Promise<NextResponse> {
  const rpc = await admin.rpc("create_herzie", {
    p_account: accountId,
    p_name: body.name,
    p_appearance: body.appearance,
    p_friend_code: body.friendCode,
  });
  return (
    refused(rpc) ??
    herzieResponse(admin, (rpc.data as HerzieRpc).id as string, 201)
  );
}

/** Makes another of the account's herzies the one being played. */
export async function switchHerzie(
  admin: SupabaseClient,
  accountId: string,
  herzieId: string,
): Promise<NextResponse> {
  const rpc = await admin.rpc("switch_herzie", {
    p_account: accountId,
    p_herzie: herzieId,
  });
  return refused(rpc) ?? herzieResponse(admin, herzieId, 200);
}

/** Deletes one of the account's herzies, to be restored within seven days
 * or gone after. `confirmName` is its name as the player typed it. Answers
 * with the account's herzies as they are now. */
export async function deleteHerzie(
  admin: SupabaseClient,
  accountId: string,
  herzieId: string,
  confirmName: string,
): Promise<NextResponse> {
  const rpc = await admin.rpc("delete_herzie", {
    p_account: accountId,
    p_herzie: herzieId,
    p_confirm_name: confirmName,
  });
  return (
    refused(rpc, "Failed to delete herzie") ?? listHerzies(admin, accountId)
  );
}

/** Brings a deleted herzie back into a free slot. Answers with the
 * account's herzies as they are now. */
export async function restoreHerzie(
  admin: SupabaseClient,
  accountId: string,
  herzieId: string,
): Promise<NextResponse> {
  const rpc = await admin.rpc("restore_herzie", {
    p_account: accountId,
    p_herzie: herzieId,
  });
  return (
    refused(rpc, "Failed to restore herzie") ?? listHerzies(admin, accountId)
  );
}
