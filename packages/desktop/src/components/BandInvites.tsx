import { BAND, type BandOpenInvite } from "@herzies/shared";
import { useState } from "react";
import { bandAgo, bandCall } from "../lib/band";
import { notify } from "../lib/notices";
import { cn } from "../lib/utils";
import { herzies } from "../tauri-bridge";
import { BAND_SECTION } from "./BandParts";

/** A herzie's name at its longest (name.ts): what the field takes. */
const HERZIE_NAME_MAX = 20;

/**
 * Inviting by name, and the invites still open: the band window's Invites
 * tab, and a charter's founder asking for signatures (the same invites
 * under another word).
 */
export function BandInvites({
  invites,
  ask = "Invite",
  onChanged,
}: {
  /** Null until the band has been fetched. */
  invites: BandOpenInvite[] | null;
  /** What the button says. */
  ask?: "Invite" | "Ask to sign";
  /** Something changed: fetch the band again. */
  onChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [inviting, setInviting] = useState(false);
  /** What the last invite came to, under the field. */
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const now = Date.now();

  const invite = async () => {
    const who = name.trim();
    if (!who || inviting) return;
    setInviting(true);
    setSaid(null);
    const reply = await bandCall(herzies.bandInvite({ name: who }));
    setInviting(false);
    if (!reply.ok) {
      setSaid({ ok: false, text: reply.error });
      return;
    }
    // By the name the server knows them by, whatever case was typed.
    setSaid({ ok: true, text: `Invited ${reply.invite.name}` });
    setName("");
    onChanged();
  };

  const withdraw = async (id: string) => {
    if (withdrawing) return;
    setWithdrawing(id);
    const reply = await bandCall(herzies.bandInviteWithdraw(id));
    setWithdrawing(null);
    if (!reply.ok) notify(reply.error);
    // Refused or not, the list was out of date.
    onChanged();
  };

  return (
    <>
      <div className="mb-3">
        <div className="flex gap-1.5">
          <input
            className="input min-w-0 flex-1"
            placeholder="Herzie's name"
            maxLength={HERZIE_NAME_MAX}
            value={name}
            disabled={inviting}
            onChange={(e) => {
              setName(e.target.value);
              setSaid(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void invite();
            }}
          />
          <button
            type="button"
            className="btn shrink-0 text-green"
            disabled={inviting || !name.trim()}
            onClick={invite}
          >
            {inviting ? (ask === "Invite" ? "Inviting…" : "Asking…") : ask}
          </button>
        </div>
        {said && (
          <div
            className={cn("mt-1 text-ui", said.ok ? "text-green" : "text-red")}
          >
            {said.text}
          </div>
        )}
      </div>

      <div className={BAND_SECTION}>Open invites</div>
      {invites === null ? (
        <div className="text-ui text-text-dim">Loading…</div>
      ) : invites.length === 0 ? (
        <div className="text-ui text-text-dim">No open invites.</div>
      ) : (
        invites.map((inv) => (
          <div
            key={inv.id}
            className="flex items-center justify-between gap-2 border-b border-white/15 py-1.5 last:border-b-0"
          >
            <div className="min-w-0">
              <div className="truncate text-ui text-text">{inv.name}</div>
              <div className="text-[10px] text-text-dim">
                by {inv.by} · {bandAgo(inv.createdAt, now)}
              </div>
            </div>
            <button
              type="button"
              className="btn shrink-0 text-text-dim"
              disabled={withdrawing !== null}
              onClick={() => withdraw(inv.id)}
            >
              {withdrawing === inv.id ? "Withdrawing…" : "Withdraw"}
            </button>
          </div>
        ))
      )}
      <div className="mt-3 text-ui-sm text-text-dim">
        An invite waits {BAND.inviteDays} days.
      </div>
    </>
  );
}
