import { diceCombineOf, getItem } from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { type ItemState, itemResponse } from "@/lib/item-units";
import { combineDiceSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/**
 * The Void combines Power Dice: DICE_COMBINE_COUNT of one for one of the
 * next up (void.ts DICE_COMBINES), `times` over in one go. Which die makes
 * which, and how many it takes, come from the shared table here;
 * combine_dice (00188) counts the bag and changes it under the herzie's row
 * lock, all or nothing.
 */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, combineDiceSchema);
  if (isParseError(body)) return body;

  const combine = diceCombineOf(body.diceItemId);
  if (!combine) {
    return NextResponse.json(
      { error: "The Void has nothing to make of that" },
      { status: 400 },
    );
  }
  const times = body.times ?? 1;
  const from = getItem(combine.from)?.name ?? "dice";

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("combine_dice", {
    p_user: auth.userId,
    p_from: combine.from,
    p_into: combine.into,
    p_count: combine.count,
    p_times: times,
  });
  if (error) {
    return NextResponse.json({ error: "Combining failed" }, { status: 500 });
  }

  const result = data as {
    ok: boolean;
    reason?: string;
    made?: number;
    state?: ItemState;
  } | null;
  if (!result?.ok || !result.state) {
    const reasons: Record<string, string> = {
      "not-found": "Herzie not found",
      "unknown-dice": "The Void has nothing to make of that",
      "not-enough": `That takes ${combine.count * times} ${from} in your bag`,
      "bag-full": "Your bag is full",
    };
    return NextResponse.json(
      { error: reasons[result?.reason ?? ""] ?? "Combining failed" },
      { status: 400 },
    );
  }

  return NextResponse.json({
    ok: true,
    item: combine.into,
    made: result.made ?? times,
    ...itemResponse(result.state),
  });
}
