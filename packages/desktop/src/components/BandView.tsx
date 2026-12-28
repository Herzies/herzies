import {
  BAND,
  type BandMembership,
  type BandSync,
  type BandView as BandViewData,
  bandLevel,
  isBandOfficer,
  validateBandNotice,
} from "@herzies/shared";
import { useCallback, useRef, useState } from "react";
import { usePoll } from "../hooks/usePoll";
import { logActivity } from "../lib/activity";
import { bandCall, charterLapses } from "../lib/band";
import { useEscape } from "../lib/escapeStack";
import { notify } from "../lib/notices";
import { cn } from "../lib/utils";
import { herzies, useWindowFocused } from "../tauri-bridge";
import { BandCharter } from "./BandCharter";
import { BandInvites } from "./BandInvites";
import { BandLog } from "./BandLog";
import { BandMembers } from "./BandMembers";
import { BAND_SECTION, BandLevelBar, ConfirmButton } from "./BandParts";
import { Checkbox } from "./Checkbox";
import { List } from "./List";
import { TabButton } from "./TabButton";
import { View } from "./View";

const POLL_MS = 15_000;

type Tab = "members" | "invites" | "log" | "settings";

const LOADING = (
  <div className="pt-5 text-center text-ui text-text-dim">Loading…</div>
);

/**
 * The Band window (G): the band's name, level and notice over its roster,
 * its open invites, its log and its settings. With a charter still
 * gathering signatures it shows the charter instead (BandCharter).
 *
 * The header draws from the membership every sync carries, so it's there
 * at once; the rest comes from the band's own fetch, polled while the
 * window is open and fetched again after everything done in it.
 */
export function BandView({
  band,
  myCode,
  active,
  onOpenProfile,
}: {
  band: BandSync | null | undefined;
  /** The viewer's friend code: which member it is. */
  myCode: string;
  /** False while the window is shut: no polling from behind the screen. */
  active: boolean;
  onOpenProfile: (friendCode: string) => void;
}) {
  const membership = band?.membership ?? null;
  // The last band shown stays drawn while the window fades out after
  // leaving it (main.tsx closes the window when the membership goes).
  const last = useRef(membership);
  if (membership) last.current = membership;
  const m = last.current;

  const [fetched, setFetched] = useState<BandViewData | null>(null);
  /** Bumped after an action: the log is fetched again too. */
  const [changes, setChanges] = useState(0);
  const [tabChosen, setTab] = useState<Tab>("members");
  const focused = useWindowFocused();

  usePoll(
    (alive) => {
      herzies
        .bandView()
        .then((v) => {
          if (alive() && v) setFetched(v);
        })
        .catch(() => {});
    },
    {
      enabled: active && !!membership,
      focused,
      everyMs: POLL_MS,
      key: membership?.id ?? "",
    },
  );

  /** After an action: the band as it is now, before the caller moves on,
   * so what it shows next is already the new state. */
  const refresh = useCallback(async () => {
    const v = await herzies.bandView().catch(() => null);
    if (v) setFetched(v);
    setChanges((n) => n + 1);
  }, []);

  if (!m) return null;
  // Not another band's roster under this one's name.
  const view = fetched?.band.id === m.id ? fetched : null;
  const officer = isBandOfficer(m.role);
  // A Rookie has no Invites tab: demoted while on it, back to Members.
  const tab = tabChosen === "invites" && !officer ? "members" : tabChosen;

  return (
    <View colour="cyan" childrenClassName="flex min-h-0 flex-col">
      <BandHeader m={m} view={view} onChanged={refresh} />

      {!m.founded ? (
        <BandCharter
          membership={m}
          view={view}
          myCode={myCode}
          onOpenProfile={onOpenProfile}
          onChanged={refresh}
        />
      ) : (
        <>
          <div className="mb-2 flex shrink-0 gap-1 border-b border-white/15 text-ui">
            <TabButton
              active={tab === "members"}
              onClick={() => setTab("members")}
            >
              Members
            </TabButton>
            {officer && (
              <TabButton
                active={tab === "invites"}
                onClick={() => setTab("invites")}
              >
                Invites
                {view && view.invites.length > 0 && (
                  <span className="ml-1 text-text-dim">
                    ({view.invites.length})
                  </span>
                )}
              </TabButton>
            )}
            <TabButton active={tab === "log"} onClick={() => setTab("log")}>
              Log
            </TabButton>
            <TabButton
              active={tab === "settings"}
              onClick={() => setTab("settings")}
            >
              Settings
            </TabButton>
          </div>

          {tab === "members" && (
            <List className="min-h-0 flex-1">
              {view ? (
                <BandMembers
                  members={view.members}
                  myCode={myCode}
                  myRole={m.role}
                  onOpenProfile={onOpenProfile}
                  onChanged={refresh}
                />
              ) : (
                LOADING
              )}
            </List>
          )}
          {tab === "invites" && (
            <List className="min-h-0 flex-1">
              <BandInvites
                invites={view ? view.invites : null}
                onChanged={refresh}
              />
            </List>
          )}
          {tab === "log" && (
            <BandLog active={active && !!membership} changes={changes} />
          )}
          {tab === "settings" && (
            <List className="min-h-0 flex-1">
              <BandSettings m={m} view={view} onChanged={refresh} />
            </List>
          )}
        </>
      )}
    </View>
  );
}

/** Tag, name, level and members; the XP bar (a charter: its signatures and
 * when it lapses); the notice. */
function BandHeader({
  m,
  view,
  onChanged,
}: {
  m: BandMembership;
  view: BandViewData | null;
  onChanged: () => Promise<void>;
}) {
  return (
    <div className="mb-3 shrink-0">
      <div className="flex items-baseline gap-2">
        <span
          className={cn(
            "shrink-0 text-ui font-bold tracking-[0.08em]",
            // A charter's tag isn't worn yet.
            m.founded ? "text-green" : "text-text-dim",
          )}
        >
          {m.tag}
        </span>
        <span className="min-w-0 truncate text-ui-lg font-bold text-text">
          {m.name}
        </span>
        {m.founded && (
          <span className="ml-auto shrink-0 text-[10px] text-text-dim">
            Lv. {bandLevel(m.xp)} · {m.members}/{BAND.maxMembers} members
          </span>
        )}
      </div>
      {m.founded ? (
        <>
          <BandLevelBar className="mt-1.5" xp={m.xp} />
          {view && (
            <BandNotice
              notice={view.band.notice}
              canEdit={isBandOfficer(m.role)}
              onChanged={onChanged}
            />
          )}
        </>
      ) : (
        <div className="mt-1 flex items-baseline justify-between gap-2 text-ui">
          <span className="text-text">
            Charter · {m.members - 1}/{BAND.signers} signatures
          </span>
          <span className="shrink-0 text-ui-sm text-text-dim">
            {charterLapses(m.lapsesAt, Date.now())}
          </span>
        </div>
      )}
    </div>
  );
}

const LINK =
  "shrink-0 cursor-pointer border-none bg-transparent p-0 text-[10px] text-text-dim hover:text-text";

/** The band's notice: a line for everyone, a field for the Kingpin and
 * Executives when they edit it. */
function BandNotice({
  notice,
  canEdit,
  onChanged,
}: {
  notice: string;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const editing = draft !== null;
  const cancel = () => {
    if (saving) return;
    setDraft(null);
    setRefused(null);
  };
  // Its own Escape layer while editing: Escape leaves the field, not the
  // window under it.
  useEscape(cancel, editing);

  if (!editing) {
    if (!notice) {
      return canEdit ? (
        <button
          type="button"
          className={cn(LINK, "mt-1.5")}
          onClick={() => setDraft("")}
        >
          Add a notice
        </button>
      ) : null;
    }
    return (
      <div className="mt-1.5 flex items-baseline gap-2 text-ui text-text">
        <span className="min-w-0 flex-1 wrap-break-word">{notice}</span>
        {canEdit && (
          <button
            type="button"
            className={LINK}
            onClick={() => setDraft(notice)}
          >
            Edit
          </button>
        )}
      </div>
    );
  }

  const trimmed = draft.trim();
  const invalid = validateBandNotice(trimmed);
  const save = async () => {
    if (saving || invalid) return;
    if (trimmed === notice) {
      cancel();
      return;
    }
    setSaving(true);
    setRefused(null);
    const reply = await bandCall(herzies.bandSetNotice(trimmed));
    if (!reply.ok) {
      setSaving(false);
      setRefused(reply.error);
      return;
    }
    await onChanged();
    setSaving(false);
    setDraft(null);
  };

  return (
    <div className="mt-1.5">
      <div className="flex gap-1.5">
        <input
          className="input min-w-0 flex-1"
          // biome-ignore lint/a11y/noAutofocus: the field appears because Edit was pressed
          autoFocus
          placeholder="A line for the band"
          maxLength={BAND.noticeMax}
          value={draft}
          disabled={saving}
          onChange={(e) => {
            setDraft(e.target.value);
            setRefused(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
          }}
        />
        <button
          type="button"
          className="btn shrink-0 text-green"
          disabled={saving || invalid !== null}
          onClick={save}
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          className="btn shrink-0"
          disabled={saving}
          onClick={cancel}
        >
          Cancel
        </button>
      </div>
      {(invalid ?? refused) && (
        <div className="mt-1 text-ui text-red">{invalid ?? refused}</div>
      )}
    </div>
  );
}

/** The warehouse switch, claiming the crown when it's this herzie's to
 * claim, and leaving. */
function BandSettings({
  m,
  view,
  onChanged,
}: {
  m: BandMembership;
  view: BandViewData | null;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<"warehouse" | "claim" | "leave" | null>(
    null,
  );
  /** The last refusal, under the control it came from. */
  const [refused, setRefused] = useState<{
    at: "warehouse" | "claim" | "leave";
    text: string;
  } | null>(null);
  const kingpin = m.role === "kingpin";
  const alone = m.members <= 1;

  const setOpen = async (open: boolean) => {
    if (busy) return;
    setBusy("warehouse");
    setRefused(null);
    const reply = await bandCall(herzies.bandSetWarehouseOpen(open));
    if (!reply.ok) setRefused({ at: "warehouse", text: reply.error });
    else await onChanged();
    setBusy(null);
  };

  // Says nothing itself: the new role is news like any other
  // (lib/band.ts, bandNews).
  const claim = async () => {
    if (busy) return;
    setBusy("claim");
    setRefused(null);
    const reply = await bandCall(herzies.bandClaimCrown());
    if (!reply.ok) setRefused({ at: "claim", text: reply.error });
    else await onChanged();
    setBusy(null);
  };

  // The window closes by itself once the membership is gone (main.tsx).
  const leave = async () => {
    if (busy) return;
    setBusy("leave");
    setRefused(null);
    const reply = await bandCall(herzies.bandLeave());
    setBusy(null);
    if (!reply.ok) {
      setRefused({ at: "leave", text: reply.error });
      return;
    }
    const line = `${reply.disbanded ? "Disbanded" : "Left"} "${m.name}"`;
    notify(line, { kind: "success" });
    logActivity(line);
  };

  const refusal = (at: "warehouse" | "claim" | "leave") =>
    refused?.at === at ? (
      <div className="mt-1 text-ui text-red">{refused.text}</div>
    ) : null;

  return (
    <>
      <section className="mb-4">
        <div className={BAND_SECTION}>Warehouse</div>
        <Checkbox
          checked={m.openWarehouse}
          disabled={!kingpin || busy === "warehouse"}
          onChange={setOpen}
          className="text-ui"
        >
          Rookies may take from the warehouse
        </Checkbox>
        {refusal("warehouse")}
      </section>

      {view?.canClaim && (
        <section className="mb-4">
          <div className={BAND_SECTION}>The crown</div>
          <div className="mb-1.5 text-ui text-text-dim">
            The Kingpin has been away {BAND.claimDays} days. You're next in
            line.
          </div>
          <ConfirmButton
            label="Claim the crown"
            confirmLabel="Yes, claim it"
            busyLabel="Claiming…"
            busy={busy === "claim"}
            disabled={busy !== null}
            onConfirm={claim}
          />
          {refusal("claim")}
        </section>
      )}

      <section className="mb-4">
        <div className={BAND_SECTION}>Leave</div>
        <ConfirmButton
          label="Leave band"
          // A Kingpin alone takes the band with it.
          confirmLabel={kingpin ? "Yes, disband" : "Yes, leave"}
          busyLabel={kingpin ? "Disbanding…" : "Leaving…"}
          busy={busy === "leave"}
          disabled={busy !== null || (kingpin && !alone)}
          onConfirm={leave}
        />
        {refusal("leave")}
        <div className="mt-1.5 text-ui-sm text-text-dim">
          {kingpin && !alone && (
            <div>Hand over the crown or disband first.</div>
          )}
          <div>
            After leaving, you wait {BAND.rejoinHours} hours before joining
            another.
          </div>
          {kingpin && (
            <div className="mt-1.5">
              Rename or disband the band at Pepper, outside the Town Hall.
            </div>
          )}
        </div>
      </section>
    </>
  );
}
