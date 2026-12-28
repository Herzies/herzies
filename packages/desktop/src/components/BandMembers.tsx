import {
  BAND_ROLE_LABELS,
  type BandMember,
  type BandRole,
} from "@herzies/shared";
import { useState } from "react";
import { bandAgo, bandCall, isBandOnline } from "../lib/band";
import { notify } from "../lib/notices";
import { cn } from "../lib/utils";
import { type BandReply, herzies } from "../tauri-bridge";
import { Coin } from "./Coin";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";

const ROLE_COLOUR: Record<BandRole, string> = {
  kingpin: "text-yellow",
  executive: "text-cyan",
  rookie: "text-text-dim",
};

/** The role column's width, and so where a row's name begins. */
const ROLE_COLUMN_PX = 58;

/** A member's menu, open at a point. Keyed by friend code: the roster is
 * refetched under it. */
type MemberMenu = {
  code: string;
  x: number;
  y: number;
  /** The second step of handing the crown over or kicking: the menu swaps
   * to a confirm pair in place, as the friends list's "Remove friend". */
  confirm: "crown" | "kick" | null;
};

/**
 * The band's roster, in the order the server gives it: role, name, level,
 * when it was last seen and what it has given. A row opens a menu: its
 * profile, and for the Kingpin what a Kingpin may do to it.
 *
 * A charter's list is the same rows without ranks or coins: the founder is
 * marked, and nobody is managed yet.
 */
export function BandMembers({
  members,
  myCode,
  myRole,
  charter = false,
  onOpenProfile,
  onChanged,
}: {
  members: BandMember[];
  /** The viewer's friend code: its own row is marked, and has no rank menu. */
  myCode: string;
  myRole: BandRole;
  charter?: boolean;
  onOpenProfile: (friendCode: string) => void;
  /** Something changed: fetch the band again. */
  onChanged: () => void;
}) {
  const [menu, setMenu] = useState<MemberMenu | null>(null);
  /** The member an action is in flight for: its row waits. */
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const now = Date.now();

  /** Does something to a member: a refusal as a notice, a success as
   * `done`. These are done to someone else, so they speak for themselves
   * (lib/band.ts, bandNews). */
  const act = async (
    member: BandMember,
    call: () => Promise<BandReply>,
    done: string,
  ) => {
    setMenu(null);
    if (busyCode) return;
    setBusyCode(member.friendCode);
    const reply = await bandCall(call());
    setBusyCode(null);
    if (!reply.ok) {
      notify(reply.error);
      return;
    }
    notify(done, { kind: "success" });
    onChanged();
  };

  const menuItems = (target: MemberMenu, m: BandMember): ContextMenuItem[] => {
    const cancel = { label: "Cancel", onClick: () => setMenu(null) };
    if (target.confirm === "crown") {
      return [
        {
          label: "Yes, hand it over",
          onClick: () =>
            act(
              m,
              () => herzies.bandHandCrown(m.friendCode),
              `${m.name} is the Kingpin now`,
            ),
        },
        cancel,
      ];
    }
    if (target.confirm === "kick") {
      return [
        {
          label: "Yes, kick",
          onClick: () =>
            act(m, () => herzies.bandKick(m.friendCode), `Kicked ${m.name}`),
        },
        cancel,
      ];
    }
    const items: ContextMenuItem[] = [
      {
        label: "Profile",
        onClick: () => {
          setMenu(null);
          onOpenProfile(m.friendCode);
        },
      },
    ];
    if (charter || myRole !== "kingpin" || m.friendCode === myCode)
      return items;
    return [
      ...items,
      m.role === "rookie"
        ? {
            label: "Make Executive",
            onClick: () =>
              act(
                m,
                () => herzies.bandSetRole(m.friendCode, "executive"),
                `Made ${m.name} an Executive`,
              ),
          }
        : {
            label: "Make Rookie",
            onClick: () =>
              act(
                m,
                () => herzies.bandSetRole(m.friendCode, "rookie"),
                `Made ${m.name} a Rookie`,
              ),
          },
      {
        label: "Hand over the crown",
        onClick: () => setMenu({ ...target, confirm: "crown" }),
      },
      {
        label: "Kick",
        onClick: () => setMenu({ ...target, confirm: "kick" }),
      },
    ];
  };

  const menuMember = menu && members.find((m) => m.friendCode === menu.code);

  return (
    <>
      {members.map((m) => {
        const me = m.friendCode === myCode;
        const online = isBandOnline(m.lastSeenAt, now);
        const open = (e: React.MouseEvent) => {
          e.preventDefault();
          // Pressed from the keyboard there's no pointer to open at: under
          // the row's name, then.
          const row = e.currentTarget.getBoundingClientRect();
          const keyed = e.clientX === 0 && e.clientY === 0;
          setMenu({
            code: m.friendCode,
            x: keyed ? row.left + ROLE_COLUMN_PX : e.clientX,
            y: keyed ? row.bottom : e.clientY,
            confirm: null,
          });
        };
        return (
          <div
            key={m.friendCode}
            className="border-b border-white/15 last:border-b-0"
          >
            <button
              type="button"
              className="group flex w-full cursor-pointer items-baseline gap-2 py-1.5 text-left disabled:cursor-default disabled:opacity-50"
              disabled={busyCode === m.friendCode}
              onClick={open}
              onContextMenu={open}
            >
              <span
                style={{ width: ROLE_COLUMN_PX }}
                className={cn(
                  "shrink-0 text-[10px]",
                  charter ? "text-yellow" : ROLE_COLOUR[m.role],
                )}
              >
                {charter
                  ? m.role === "kingpin"
                    ? "Founder"
                    : ""
                  : BAND_ROLE_LABELS[m.role]}
              </span>
              <span
                className={cn(
                  "min-w-0 truncate text-ui",
                  me
                    ? "font-bold text-cyan"
                    : "text-text group-hover:text-cyan",
                )}
              >
                {m.name}
              </span>
              <span className="shrink-0 text-[10px] text-text-dim">
                Lv. {m.level}
              </span>
              <span className="ml-auto shrink-0 text-[10px] text-text-dim">
                {online ? (
                  <>
                    <span className="text-green">●</span> online
                  </>
                ) : (
                  bandAgo(m.lastSeenAt, now)
                )}
              </span>
              {!charter && (
                <span className="w-[52px] shrink-0 text-right text-[10px] text-text-dim">
                  <Coin amount={m.donated} />
                </span>
              )}
            </button>
          </div>
        );
      })}
      {menu && menuMember && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems(menu, menuMember)}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
