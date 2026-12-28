import type { WarehouseView } from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { bandOk, bandRpc } from "@/lib/band";
import { type ItemState, itemResponse } from "@/lib/item-units";
import { bandDepositSchema, isParseError, parseBody } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase-admin";

/** Puts a copy, or a stack of a stackable item, into the band's warehouse
 * (band_deposit, 00197). The copy leaves the bag: what's put in is the
 * band's. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const body = await parseBody(request, bandDepositSchema);
  if (isParseError(body)) return body;

  const admin = createAdminClient();
  const result = await bandRpc<{ state: ItemState; warehouse: WarehouseView }>(
    admin,
    "band_deposit",
    {
      p_user: auth.userId,
      p_unit: body.unitId,
      p_quantity: body.quantity ?? 1,
    },
    "Failed to put it in the warehouse",
    "deposit",
  );
  if (result instanceof NextResponse) return result;

  return bandOk(admin, auth.userId, {
    warehouse: result.warehouse,
    ...itemResponse(result.state),
  });
}
