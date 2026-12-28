import {
  BAND,
  type BandMembership,
  type BandView as BandViewData,
} from "@herzies/shared";
import { useState } from "react";
import { logActivity } from "../lib/activity";
import { bandCall } from "../lib/band";
import { notify } from "../lib/notices";
import { formatAmount } from "../lib/utils";
import { herzies } from "../tauri-bridge";
import { BandInvites } from "./BandInvites";
import { BandMembers } from "./BandMembers";
import { BAND_SECTION, ConfirmButton } from "./BandParts";
import { List } from "./List";
import { BAND_QUEST } from "./pepper";

/**
 * The Band window while the band is still a charter: who has signed, and
 * for the founder (whose quest from Pepper it is) the asking for
 * signatures, what's left of the quest and tearing it up; for a signer,
 * taking the signature back. The header above it (BandView) says how many
 * have signed and when it lapses.
 */
export function BandCharter({
  membership,
  view,
  myCode,
  onOpenProfile,
  onChanged,
}: {
  membership: BandMembership;
  /** Null until the band has been fetched. */
  view: BandViewData | null;
  myCode: string;
  onOpenProfile: (friendCode: string) => void;
  onChanged: () => Promise<void>;
}) {
  const [leaving, setLeaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const founder = membership.role === "kingpin";
  const need = BAND.signers - (membership.members - 1);

  // Tearing up and withdrawing are both leaving. Said here: nothing was
  // done to the player (lib/band.ts, bandNews). The window closes by
  // itself once the membership is gone.
  const leave = async () => {
    if (leaving) return;
    setLeaving(true);
    setRefused(null);
    const reply = await bandCall(herzies.bandLeave());
    setLeaving(false);
    if (!reply.ok) {
      setRefused(reply.error);
      return;
    }
    const line = founder
      ? `Tore up the charter for "${membership.name}"`
      : `Withdrew from the charter for "${membership.name}"`;
    notify(line, { kind: "success" });
    logActivity(line);
  };

  return (
    <List className="min-h-0 flex-1">
      <section className="mb-4">
        <div className={BAND_SECTION}>Signed</div>
        {view ? (
          <BandMembers
            members={view.members}
            myCode={myCode}
            myRole={membership.role}
            charter
            onOpenProfile={onOpenProfile}
            onChanged={onChanged}
          />
        ) : (
          <div className="text-ui text-text-dim">Loading…</div>
        )}
        {founder &&
          (need > 0 ? (
            <div className="mt-2 text-ui text-text-dim">
              {BAND_QUEST.title}: {need} more to go.
            </div>
          ) : (
            <div className="mt-2 text-ui text-yellow">
              {BAND_QUEST.title}: {BAND_QUEST.seeGiver} She's outside the Town
              Hall, and the fee is {formatAmount(BAND.foundFee)} coins.
            </div>
          ))}
      </section>

      {founder && (
        <section className="mb-4">
          <BandInvites
            invites={view ? view.invites : null}
            ask="Ask to sign"
            onChanged={onChanged}
          />
        </section>
      )}

      <section className="mb-4">
        {founder ? (
          <ConfirmButton
            label="Tear up the charter"
            confirmLabel="Yes, tear it up"
            busyLabel="Tearing up…"
            busy={leaving}
            onConfirm={leave}
          />
        ) : (
          <ConfirmButton
            label="Withdraw signature"
            confirmLabel="Yes, withdraw"
            busyLabel="Withdrawing…"
            busy={leaving}
            onConfirm={leave}
          />
        )}
        {refused && <div className="mt-1 text-ui text-red">{refused}</div>}
      </section>
    </List>
  );
}
