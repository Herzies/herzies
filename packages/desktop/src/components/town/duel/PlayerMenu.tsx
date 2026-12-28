import { type BandMembership, isBandOfficer } from "@herzies/shared";
import { DUEL, DUEL_MAPS } from "@herzies/shared/duel";
import type { TownMapId } from "@herzies/shared/town-net";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { notify } from "../../../lib/notices";
import { cn } from "../../../lib/utils";
import { herzies } from "../../../tauri-bridge";
import { ContextMenu, type ContextMenuItem } from "../../ContextMenu";
import { bandTagClass, useMyTownBand } from "../band";
import { entityAt } from "../combat/skills";
import type { RemotePlayer } from "../net/TownConnection";
import { townSave } from "../runtime";
import { TitleLine } from "../TitleLine";
import { cancelChallenge, challenge } from "./actions";
import { closePlayerMenu, duel, duelOf, inDuel, useDuel } from "./store";

/** The player's band, from the app's state: who may invite is the
 * band's business, which the room knows nothing of. */
function useBandMembership(): BandMembership | null {
  const [membership, setMembership] = useState<BandMembership | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let live = true;
    herzies
      .getState()
      .then((s) => {
        if (live) setMembership(s.band?.membership ?? null);
      })
      .catch(() => {});
    const off = herzies.onStateUpdate((s) =>
      setMembership(s.band?.membership ?? null),
    );
    return () => {
      live = false;
      off();
    };
  }, []);
  return membership;
}

/** Invite the herzie with this friend code to the player's band, and say
 * how it went: the server's own words when it refuses. */
async function inviteToBand(friendCode: string, name: string, band: string) {
  try {
    const reply = await herzies.bandInvite({ friendCode });
    if (reply.ok) notify(`Invited ${name} to "${band}"`, { kind: "success" });
    else notify(reply.error, { kind: "error" });
  } catch {
    notify("Couldn't send the invite. Try again in a moment.", {
      kind: "error",
    });
  }
}

/**
 * The menu a remote herzie's name opens: their profile, an invite to your
 * band if you may hand them out and they're in none, and a challenge to
 * a duel where there are duels (greyed, with why, when it can't be: too
 * far, or someone's in one already).
 */
export function PlayerMenu({
  remote,
  onOpenProfile,
}: {
  remote: RemotePlayer;
  onOpenProfile?: (friendCode: string) => void;
}) {
  useDuel();
  const membership = useBandMembership();
  const myBand = useMyTownBand();
  // Walking up to them lights it up: the distance is looked at again.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);
  const menu = duel.menu;
  if (!menu || menu.id !== remote.id) return null;
  const at = entityAt.get(remote.id);
  const far =
    !at ||
    Math.hypot(at.x - townSave.x, at.z - townSave.z) > DUEL.challengeRange;
  const busy = inDuel() || !!duelOf(remote.id);
  const items: ContextMenuItem[] = [];
  if (onOpenProfile)
    items.push({
      label: "Profile",
      onClick: () => {
        closePlayerMenu();
        onOpenProfile(remote.look.seed);
      },
    });
  if (membership?.founded && isBandOfficer(membership.role) && !remote.band)
    items.push({
      label: "Invite to band",
      onClick: () => {
        closePlayerMenu();
        void inviteToBand(remote.look.seed, remote.name, membership.name);
      },
    });
  if (DUEL_MAPS.has(townSave.map as TownMapId)) {
    if (duel.outgoing?.to === remote.id)
      items.push({
        label: "Cancel challenge",
        onClick: () => {
          closePlayerMenu();
          cancelChallenge();
        },
      });
    else
      items.push({
        label: "Duel",
        disabled: busy || far,
        ...(busy ? { hint: "In a duel" } : far ? { hint: "Get closer" } : {}),
        onClick: () => {
          closePlayerMenu();
          challenge(remote.id);
        },
      });
  }
  if (!items.length) return null;
  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      items={items}
      onClose={closePlayerMenu}
      numbered
      heading={
        <>
          <div className="font-medium text-white">
            {remote.band ? (
              <span
                className={cn(
                  "mr-1",
                  bandTagClass(remote.band.id === myBand?.id),
                )}
              >
                {remote.band.tag}
              </span>
            ) : null}
            {remote.name}
          </div>
          <TitleLine id={remote.title} className="text-ui-sm" />
        </>
      }
    />
  );
}
