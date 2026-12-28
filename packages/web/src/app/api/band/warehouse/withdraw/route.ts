import type { WarehouseView } from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc } from "@/lib/band";
import { type ItemState, itemResponse } from "@/lib/item-units";
import { bandWithdrawSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** Takes a tile, or part of a stack, out of the band's warehouse into the
 * caller's bag (band_withdraw, 00196): the very copy that went in, with
 * its upgrade level. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandWithdrawSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const result = await bandRpc<{ state: ItemState; warehouse: WarehouseView }>(
    admin,
    "band_withdraw",
    {
      p_user: auth.userId,
      p_entry: body.entryId,
      p_quantity: body.quantity ?? 1,
    },
    "Failed to take it from the warehouse",
    "withdraw",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId, {
    warehouse: result.warehouse,
    ...itemResponse(result.state),
  });
}
