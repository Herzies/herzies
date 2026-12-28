import {
  BAND,
  type BandMembership,
  type BandSync,
  bandLevel,
  DEFAULT_Y_ANGLE,
  normalizeBandName,
  normalizeBandTag,
  PEPPER_EQUIPPED,
  PEPPER_NAME,
  PEPPER_SEED,
  PEPPER_STAGE,
  SpeechBubble,
  useChatter,
  validateBandName,
  validateBandTag,
} from "@herzies/shared";
import { HerzieView } from "@herzies/shared/gl";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { charterLapses } from "../lib/band";
import { useEscape } from "../lib/escapeStack";
import { notify } from "../lib/notices";
import { useHerzieStage } from "../lib/overlayStage";
import { cn, formatAmount } from "../lib/utils";
import { type BandReply, herzies } from "../tauri-bridge";
import { BAND_SECTION, BandLevelBar } from "./BandParts";
import { Coin, CoinBalance } from "./Coin";
import {
  BAND_QUEST,
  bandQuestStage,
  canGiveNow,
  charterSigned,
  GIVE_PICKS,
  type HeldBandQuest,
  heldBandQuest,
  PEPPER_SAYS,
  type PepperState,
  pepperLines,
  pepperState,
} from "./pepper";
import { SegmentBar } from "./SegmentBar";
import { formatIn } from "./TownScene";
import { bandTagClass } from "./town/band";

const SECTION = "mb-1.5 text-[10px] tracking-wider text-text-dim uppercase";

/** How long after the last keystroke the server is asked whether a name
 * and a tag are taken. */
const CHECK_AFTER_MS = 300;

/** A refusal as the panel shows it: the server's line, and when the wait
 * it speaks of is over, where it says. */
function refusalLine(refusal: { error: string; until?: string }): string {
  if (!refusal.until || Date.parse(refusal.until) <= Date.now())
    return refusal.error;
  return `${refusal.error} (again in ${formatIn(refusal.until)})`;
}

/**
 * One thing done at Pepper: whether its call is in flight (it can't be made
 * twice), and the line it was refused with. `run` answers the reply when it
 * went through, the refusal when the server said no, and null when the
 * server couldn't be reached.
 */
function useBandAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flying = useRef(false);
  const run = async <T,>(
    call: () => Promise<BandReply<T>>,
  ): Promise<BandReply<T> | null> => {
    if (flying.current) return null;
    flying.current = true;
    setBusy(true);
    setError(null);
    try {
      const reply = await call();
      if (!reply.ok) setError(refusalLine(reply));
      return reply;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      flying.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** A refusal, under what was refused. */
function Refusal({ children }: { children: string | null }) {
  return children ? <div className="text-ui text-red">{children}</div> : null;
}

/**
 * A band's name and tag as they're typed: what's wrong with each (their
 * shape and the word filter at once, whether another band has them a
 * moment after the typing stops), and whether both would do.
 */
function useBandNames(initialName = "", initialTag = "") {
  const [name, setName] = useState(initialName);
  const [tag, setTag] = useState(initialTag);
  const cleanName = normalizeBandName(name);
  const cleanTag = normalizeBandTag(tag);
  const nameShape = cleanName ? validateBandName(cleanName) : null;
  const tagShape = cleanTag ? validateBandTag(cleanTag) : null;
  const nameAsks = cleanName !== "" && nameShape === null;
  const tagAsks = cleanTag !== "" && tagShape === null;

  /** What the server said of a name and a tag: only good for those two. */
  const [checked, setChecked] = useState<{
    name: string;
    tag: string;
    nameError: string | null;
    tagError: string | null;
  } | null>(null);
  useEffect(() => {
    // Nothing to look up while neither could be a band's anyway.
    if (!nameAsks && !tagAsks) return;
    let stale = false;
    const timer = setTimeout(() => {
      herzies
        .bandCheck(cleanName, cleanTag)
        // Unreachable: the form goes on, and the charter itself is refused
        // if either is taken.
        .catch(() => ({ nameError: null, tagError: null }))
        .then((answer) => {
          if (!stale) setChecked({ name: cleanName, tag: cleanTag, ...answer });
        });
    }, CHECK_AFTER_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [cleanName, cleanTag, nameAsks, tagAsks]);

  const fresh =
    checked !== null && checked.name === cleanName && checked.tag === cleanTag;
  // An empty field has no problem yet, whatever the server made of it.
  const nameError = cleanName
    ? (nameShape ?? (fresh ? checked.nameError : null))
    : null;
  const tagError = cleanTag
    ? (tagShape ?? (fresh ? checked.tagError : null))
    : null;
  return {
    name,
    tag,
    setName,
    /** Shown in capitals as it's typed: that's how it will be worn. */
    setTag: (typed: string) => setTag(typed.toUpperCase()),
    cleanName,
    cleanTag,
    nameError,
    tagError,
    /** Both are valid, and the server says both are free. */
    free: nameAsks && tagAsks && fresh && !nameError && !tagError,
  };
}

/** The two fields of a charter or a rename, each one's problem under them,
 * and how the tag will be worn over the herzie's own name in Town. */
function NameFields({
  names,
  herzieName,
  disabled = false,
}: {
  names: ReturnType<typeof useBandNames>;
  herzieName: string;
  disabled?: boolean;
}) {
  return (
    <>
      <div className="flex gap-1.5">
        <input
          className="input min-w-0 flex-1"
          aria-label="Band name"
          placeholder="Band name"
          maxLength={BAND.nameMax}
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
          value={names.name}
          onChange={(e) => names.setName(e.target.value)}
        />
        <input
          className="input w-[58px] text-center tracking-[0.08em]"
          aria-label="Band tag"
          placeholder="TAG"
          maxLength={BAND.tagMax}
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
          value={names.tag}
          onChange={(e) => names.setTag(e.target.value)}
        />
      </div>
      <Refusal>{names.nameError}</Refusal>
      <Refusal>{names.tagError}</Refusal>
      {names.cleanTag ? (
        // As a name plate in Town (RemotePlayers): the tag on its small
        // line over the name.
        <div className="flex justify-center py-1">
          <div className="flex flex-col items-center rounded bg-black/55 px-2.5 py-1">
            <span className={bandTagClass(true)}>{names.cleanTag}</span>
            <span className="text-[11px] font-medium leading-tight text-white">
              {herzieName}
            </span>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** A band or a charter on one line: its tag, its name, and what's said of
 * it on the right. */
function BandLine({
  band,
  children,
}: {
  band: { name: string; tag: string };
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-ui">
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="shrink-0 font-medium tracking-[0.08em] text-green">
          {band.tag}
        </span>
        <span className="truncate font-bold text-text">{band.name}</span>
      </span>
      <span className="shrink-0">{children}</span>
    </div>
  );
}

/** A button that asks once more before it does what it says: it swaps to
 * a red "Yes, …" and "Cancel", as "Remove friend" does. */
function ConfirmButton({
  label,
  yes,
  busyLabel,
  busy,
  onConfirm,
}: {
  label: string;
  yes: string;
  busyLabel: string;
  busy: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  useEscape(() => setAsking(false), asking && !busy);
  if (!asking)
    return (
      <div>
        <button
          type="button"
          className="btn text-text-dim"
          onClick={() => setAsking(true)}
        >
          {label}
        </button>
      </div>
    );
  return (
    <div className="flex gap-1.5">
      <button
        type="button"
        className="btn text-red"
        disabled={busy}
        onClick={onConfirm}
      >
        {busy ? busyLabel : yes}
      </button>
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() => setAsking(false)}
      >
        Cancel
      </button>
    </div>
  );
}

/** What a fee costs, beside its button: the fee, or that it's out of
 * reach. */
function Fee({ amount, currency }: { amount: number; currency: number }) {
  return (
    <span className="text-ui text-text-dim">
      {currency < amount ? "You need " : null}
      <Coin amount={amount} />
    </span>
  );
}

/** The quest's own row, as Pip's quests have theirs: its title, and what's
 * said of it on the right. */
function QuestTitle({
  dim = false,
  children,
}: {
  dim?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span
        className={cn("text-ui font-bold", dim ? "text-text-dim" : "text-text")}
      >
        {BAND_QUEST.title}
      </span>
      {children}
    </div>
  );
}

/**
 * Pepper's quest before it's accepted: what founding takes, its objectives,
 * what it earns and how long it's good for. Accepting it is taking a
 * charter, and a charter has a name: Accept asks for one (CharterForm), and
 * nothing is accepted until the charter is taken. To a herzie too young the
 * same offer is shown `locked`, with the level it needs where Accept would
 * be.
 */
function QuestOffer({
  locked,
  herzieName,
  onNaming,
  onTaken,
  onCooling,
}: {
  locked: boolean;
  herzieName: string;
  /** Accept was pressed: the charter wants its name next. */
  onNaming: () => void;
  /** The charter was taken, for the band of this name. */
  onTaken: (name: string) => void;
  /** Refused: the herzie left a band too recently (until then, if said). */
  onCooling: (until: string | undefined) => void;
}) {
  const [naming, setNaming] = useState(false);
  if (naming && !locked)
    return (
      <CharterForm
        herzieName={herzieName}
        onBack={() => setNaming(false)}
        onTaken={onTaken}
        onCooling={onCooling}
      />
    );
  return (
    <div className="flex flex-col gap-1.5">
      <div className={cn(SECTION, "mb-0")}>Quest</div>
      <div className="flex flex-col gap-1 border-t border-white/15 pt-1.5">
        <QuestTitle dim={locked} />
        <div className="text-ui-sm text-text-dim">{BAND_QUEST.pitch}</div>
      </div>
      <div
        className={cn(
          "flex flex-col gap-0.5 text-ui text-text",
          locked && "opacity-50",
        )}
      >
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          <li>{BAND_QUEST.objectives.sign}</li>
          <li className="flex items-baseline justify-between gap-2">
            <span>{BAND_QUEST.objectives.fee}</span>
            <span className="shrink-0">
              <Coin amount={BAND.foundFee} />
            </span>
          </li>
        </ul>
        <div className="text-text-dim">Reward: {BAND_QUEST.reward}</div>
      </div>
      {locked ? (
        <div className="pt-1 text-ui text-text-dim">
          <span className="text-yellow">{BAND_QUEST.locked}.</span>{" "}
          {BAND_QUEST.join}
        </div>
      ) : (
        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            className="btn text-green"
            onClick={() => {
              setNaming(true);
              onNaming();
            }}
          >
            Accept
          </button>
          <span className="text-ui-sm text-text-dim">{BAND_QUEST.lapses}</span>
        </div>
      )}
    </div>
  );
}

/** Accepting the quest: the charter's name and tag, the server's word that
 * both are free, and the taking of it. Back returns to the offer with
 * nothing taken. */
function CharterForm({
  herzieName,
  onBack,
  onTaken,
  onCooling,
}: {
  herzieName: string;
  onBack: () => void;
  onTaken: (name: string) => void;
  onCooling: (until: string | undefined) => void;
}) {
  const names = useBandNames();
  const { busy, error, run } = useBandAction();
  const take = async (e: FormEvent) => {
    e.preventDefault();
    if (!names.free) return;
    const name = names.cleanName;
    const reply = await run(() => herzies.bandCharter(name, names.cleanTag));
    if (reply?.ok) onTaken(name);
    else if (reply?.reason === "cooldown") onCooling(reply.until);
  };
  return (
    <form className="flex flex-col gap-1.5" onSubmit={take}>
      <div className={cn(SECTION, "mb-0")}>Quest</div>
      <div className="flex flex-col gap-1 border-t border-white/15 pt-1.5">
        <QuestTitle />
        <div className="text-ui-sm text-text-dim">
          Name the charter. The name and the tag are held for it.
        </div>
      </div>
      <NameFields names={names} herzieName={herzieName} disabled={busy} />
      <div className="flex gap-1.5">
        <button
          type="submit"
          className="btn text-green"
          disabled={busy || !names.free}
        >
          {busy ? "Taking…" : "Take the charter"}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onBack}>
          Back
        </button>
      </div>
      <Refusal>{error}</Refusal>
    </form>
  );
}

/**
 * Pepper's quest once it's accepted: the charter it's for, each objective
 * and how it stands, when it lapses, and, with every signature on, its
 * turn-in for the fee. Abandoning it is tearing the charter up.
 */
function QuestCard({
  quest,
  state,
  currency,
  say,
  onLog,
}: {
  quest: HeldBandQuest;
  state: PepperState;
  currency: number;
  say: Say;
  onLog?: (msg: string) => void;
}) {
  const founding = useBandAction();
  const leaving = useBandAction();
  const { charter, signed, ready } = quest;
  const paid = currency >= BAND.foundFee;

  const turnIn = async () => {
    const reply = await founding.run(() => herzies.bandFound());
    if (!reply?.ok) return;
    say(PEPPER_SAYS.founded(charter.name), state);
    notify(`Founded "${charter.name}"`, { kind: "success" });
    onLog?.(
      `Founded "${charter.name}" with ${PEPPER_NAME} for ${formatAmount(BAND.foundFee)} coins`,
    );
  };
  const tearUp = async () => {
    const reply = await leaving.run(() => herzies.bandLeave());
    if (reply?.ok) say(PEPPER_SAYS.torn, state);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className={cn(SECTION, "mb-0")}>Quest</div>
      <div className="flex flex-col gap-1 border-t border-white/15 pt-1.5">
        <QuestTitle>
          {ready ? (
            <span className="shrink-0 text-ui-sm text-yellow">
              {BAND_QUEST.ready}
            </span>
          ) : null}
        </QuestTitle>
        <BandLine band={charter}>
          <span className="text-ui-sm text-text-dim">
            {charterLapses(charter.lapsesAt, Date.now())}
          </span>
        </BandLine>
        <div className="text-ui-sm text-text-dim">
          {BAND_QUEST.objectives.sign}
        </div>
        <div className="flex items-center gap-2">
          <SegmentBar
            className="flex-1"
            progress={signed / BAND.signers}
            colour={ready ? "bg-yellow" : "bg-green"}
          />
          <span className="shrink-0 text-ui-sm text-text-dim">
            {signed}/{BAND.signers}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2 text-ui-sm text-text-dim">
          <span>{BAND_QUEST.objectives.fee}</span>
          <span className={cn("shrink-0", paid && "text-green")}>
            <Coin amount={Math.min(currency, BAND.foundFee)} />/
            {formatAmount(BAND.foundFee)}
          </span>
        </div>
      </div>
      {ready ? (
        <>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              className="btn text-yellow"
              disabled={founding.busy || leaving.busy || !paid}
              onClick={turnIn}
            >
              {founding.busy ? "Turning in…" : "Turn in"}
            </button>
            <Fee amount={BAND.foundFee} currency={currency} />
          </div>
          <Refusal>{founding.error}</Refusal>
        </>
      ) : (
        <div className="text-ui text-text-dim">{BAND_QUEST.hint}</div>
      )}
      <div className="pt-1">
        <ConfirmButton
          label="Tear up the charter"
          yes="Yes, tear it up"
          busyLabel="Tearing up…"
          busy={leaving.busy || founding.busy}
          onConfirm={tearUp}
        />
      </div>
      <Refusal>{leaving.error}</Refusal>
    </div>
  );
}

/** Somebody else's charter, signed: its name and tag, its signatures, when
 * it lapses, and taking the signature back. The quest is its founder's. */
function SignedCharter({ charter }: { charter: BandMembership }) {
  const leaving = useBandAction();
  const signed = Math.min(BAND.signers, charterSigned(charter));
  return (
    <div className="flex flex-col gap-1.5">
      <div className={cn(SECTION, "mb-0")}>Signed charter</div>
      <div className="border-t border-white/15 pt-1.5">
        <BandLine band={charter}>
          <span className="text-text">
            {signed}/{BAND.signers} signatures
          </span>
        </BandLine>
        {charter.lapsesAt ? (
          <div className="text-ui text-text-dim">
            lapses in {formatIn(charter.lapsesAt)}
          </div>
        ) : null}
      </div>
      <div className="pt-1">
        <ConfirmButton
          label="Withdraw signature"
          yes="Yes, withdraw"
          busyLabel="Withdrawing…"
          busy={leaving.busy}
          onConfirm={() => leaving.run(() => herzies.bandLeave())}
        />
      </div>
      <Refusal>{leaving.error}</Refusal>
    </div>
  );
}

/** Renaming the band: the charter's two fields, filled with what it's
 * called now, and the fee. Once every BAND.renameDays. */
function RenameForm({
  band,
  herzieName,
  currency,
  say,
  onClose,
}: {
  band: BandMembership;
  herzieName: string;
  currency: number;
  say: Say;
  onClose: () => void;
}) {
  useEscape(onClose);
  const names = useBandNames(band.name, band.tag);
  const { busy, error, run } = useBandAction();
  // When it may next be renamed isn't in the sync: the band's own view
  // says. `undefined` while it's fetched; null: it may now (or the view
  // couldn't be had, and the server says so on the attempt).
  const [renameAt, setRenameAt] = useState<string | null | undefined>();
  useEffect(() => {
    let gone = false;
    herzies
      .bandView()
      .then((view) => view?.band.renameAt ?? null)
      .catch(() => null)
      .then((at) => {
        if (!gone) setRenameAt(at);
      });
    return () => {
      gone = true;
    };
  }, []);
  const waitUntil =
    renameAt && Date.parse(renameAt) > Date.now() ? renameAt : null;
  const changed = names.cleanName !== band.name || names.cleanTag !== band.tag;
  const can =
    renameAt !== undefined &&
    changed &&
    names.free &&
    currency >= BAND.renameFee;

  const rename = async (e: FormEvent) => {
    e.preventDefault();
    if (!can) return;
    const name = names.cleanName;
    const reply = await run(() => herzies.bandRename(name, names.cleanTag));
    if (!reply?.ok) return;
    say(PEPPER_SAYS.renamed);
    notify(`Renamed to "${name}"`, { kind: "success" });
    onClose();
  };

  return (
    <form className="flex flex-col gap-1.5" onSubmit={rename}>
      <NameFields
        names={names}
        herzieName={herzieName}
        disabled={busy || waitUntil !== null}
      />
      {waitUntil ? (
        <div className="text-ui text-text-dim">
          You can rename again in {formatIn(waitUntil)}
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <button type="submit" className="btn" disabled={busy || !can}>
              {busy ? "Renaming…" : "Rename"}
            </button>
            <Fee amount={BAND.renameFee} currency={currency} />
          </div>
          <Refusal>{error}</Refusal>
          <div className="text-ui text-text-dim">
            Once every {BAND.renameDays} days.
          </div>
        </>
      )}
    </form>
  );
}

/** Disbanding the band, once its name has been typed. */
function DisbandForm({
  band,
  say,
  onClose,
}: {
  band: BandMembership;
  say: Say;
  onClose: () => void;
}) {
  useEscape(onClose);
  const [typed, setTyped] = useState("");
  const { busy, error, run } = useBandAction();
  const meant = typed.trim().toLowerCase() === band.name.toLowerCase();
  const disband = async (e: FormEvent) => {
    e.preventDefault();
    if (!meant) return;
    const reply = await run(() => herzies.bandDisband(typed.trim()));
    if (!reply?.ok) return;
    say(PEPPER_SAYS.disbanded, "kingpin");
    notify(`Disbanded "${band.name}"`, { kind: "success" });
  };
  return (
    <form className="flex flex-col gap-1.5" onSubmit={disband}>
      <div className="flex gap-1.5">
        <input
          className="input min-w-0 flex-1"
          aria-label="The band's name"
          placeholder={band.name}
          maxLength={BAND.nameMax}
          spellCheck={false}
          autoComplete="off"
          disabled={busy}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <button
          type="submit"
          className="btn shrink-0 text-red"
          disabled={busy || !meant}
        >
          {busy ? "Disbanding…" : "Disband"}
        </button>
      </div>
      <Refusal>{error}</Refusal>
      <div className="text-ui text-text-dim">
        The warehouse has to be empty. Everyone is told.
      </div>
    </form>
  );
}

/** The longest amount the field takes: the day's allowance has this many
 * digits, and nothing above it can be given. */
const GIVE_DIGITS = String(BAND.donateDailyCap).length;

/** Giving coins to the Town Hall: the band's level bar, an amount, and
 * how much of the day's allowance is gone. A coin given is one band XP. */
function TownHall({
  band,
  currency,
  say,
  onLog,
}: {
  band: BandMembership;
  currency: number;
  say: Say;
  onLog?: (msg: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const { busy, error, run } = useBandAction();
  // What was given today isn't in the sync: the band's own view says as
  // the panel opens, and each gift's reply after. `undefined` while it's
  // fetched. If the view can't be had, nothing is assumed given: the
  // server refuses what's over, and says what's left.
  const [donatedToday, setDonatedToday] = useState<number | undefined>();
  /** A gift's reply is newer than a view asked for before it. */
  const told = useRef(false);
  useEffect(() => {
    let gone = false;
    herzies
      .bandView()
      .then((view) => view?.me.donatedToday ?? 0)
      .catch(() => 0)
      .then((given) => {
        if (!gone && !told.current) setDonatedToday(given);
      });
    return () => {
      gone = true;
    };
  }, []);
  /** Gifts made since the panel opened: which of her lines is next. */
  const gifts = useRef(0);

  const most =
    donatedToday === undefined
      ? 0
      : canGiveNow({ coins: currency, donatedToday });
  const amount = typed === "" ? 0 : Number(typed);
  const can = amount > 0 && amount <= most;
  const spent =
    donatedToday !== undefined && donatedToday >= BAND.donateDailyCap;

  const give = async (e: FormEvent) => {
    e.preventDefault();
    if (!can) return;
    const reply = await run(() => herzies.bandDonate(amount));
    if (!reply) return;
    if (!reply.ok) {
      if (reply.reason === "cap" && reply.left !== undefined) {
        told.current = true;
        setDonatedToday(BAND.donateDailyCap - reply.left);
      }
      return;
    }
    told.current = true;
    setDonatedToday(reply.donatedToday);
    setTyped("");
    say(
      reply.leveled
        ? PEPPER_SAYS.leveled(bandLevel(reply.xp))
        : PEPPER_SAYS.gave(gifts.current++),
    );
    onLog?.(
      `Gave ${formatAmount(amount)} coins to the Town Hall for "${band.name}"`,
    );
  };

  return (
    <form className="flex flex-col gap-1.5" onSubmit={give}>
      <div className={cn(BAND_SECTION, "mb-0")}>The Town Hall</div>
      <BandLevelBar xp={band.xp} />
      <div className="flex items-center gap-1.5">
        <input
          className="input w-[58px] min-w-0 text-right"
          aria-label="Coins to give"
          placeholder="0"
          inputMode="numeric"
          maxLength={GIVE_DIGITS}
          spellCheck={false}
          autoComplete="off"
          disabled={busy}
          value={typed}
          onChange={(e) =>
            // Digits only, and no zeros in front: "007" is 7.
            setTyped(e.target.value.replace(/\D/g, "").replace(/^0+/, ""))
          }
        />
        {GIVE_PICKS.map((pick) => (
          <button
            key={pick}
            type="button"
            className="btn text-text-dim"
            disabled={busy || pick > most}
            onClick={() => setTyped(String(pick))}
          >
            {formatAmount(pick)}
          </button>
        ))}
        <button
          type="button"
          className="btn text-text-dim"
          disabled={busy || most === 0}
          onClick={() => setTyped(String(most))}
        >
          Max
        </button>
        <button
          type="submit"
          className="btn ml-auto shrink-0 text-yellow"
          disabled={busy || !can}
        >
          {busy ? (
            "Giving…"
          ) : (
            // One box of its own: the button is a flex row, which would
            // close the space before the coin mark.
            <span>
              Give <span className="italic">H</span>
            </span>
          )}
        </button>
      </div>
      <Refusal>{error}</Refusal>
      <div className="text-ui text-text-dim">
        <div>
          Given today:{" "}
          {donatedToday === undefined ? "…" : formatAmount(donatedToday)} of{" "}
          {formatAmount(BAND.donateDailyCap)}
          {spent ? " · more tomorrow" : null}
        </div>
        <div>A coin is one band XP.</div>
      </div>
    </form>
  );
}

/** A founded band as Pepper has it in her ledger, what its members give
 * to the Town Hall, and, for its Kingpin, the two things only she does:
 * renaming it and disbanding it. */
function Band({
  band,
  kingpin,
  herzieName,
  currency,
  say,
  onLog,
}: {
  band: BandMembership;
  kingpin: boolean;
  herzieName: string;
  currency: number;
  say: Say;
  onLog?: (msg: string) => void;
}) {
  const [open, setOpen] = useState<"rename" | "disband" | null>(null);
  const toggle = (form: "rename" | "disband") => {
    if (open !== form && form === "disband") say(PEPPER_SAYS.disbanding);
    setOpen(open === form ? null : form);
  };
  const close = () => setOpen(null);
  return (
    <div className="flex flex-col gap-2">
      <BandLine band={band}>
        <span className="text-text-dim">Lv. {bandLevel(band.xp)}</span>
      </BandLine>
      <TownHall band={band} currency={currency} say={say} onLog={onLog} />
      {kingpin ? (
        <>
          <div className="flex gap-1.5">
            {(["rename", "disband"] as const).map((form) => (
              <button
                key={form}
                type="button"
                aria-expanded={open === form}
                className={cn(
                  "btn",
                  open === form ? "border-text text-text" : "text-text-dim",
                )}
                onClick={() => toggle(form)}
              >
                {form === "rename" ? "Rename" : "Disband"}
              </button>
            ))}
          </div>
          {open === "rename" ? (
            <RenameForm
              band={band}
              herzieName={herzieName}
              currency={currency}
              say={say}
              onClose={close}
            />
          ) : open === "disband" ? (
            <DisbandForm band={band} say={say} onClose={close} />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** Makes Pepper say `line` now. `from` is the state the herzie was in when
 * it did what she's answering, if doing it moves it to another: the line
 * then stands in for the one she'd greet the new state with. */
type Say = (line: string, from?: PepperState) => void;

/** Her talk: `first` as soon as she can speak, then whatever fits. Mounted
 * anew (by key) for each thing she has to say first. */
function Talk({
  first,
  lines,
  paused,
}: {
  first: string | null;
  lines: readonly string[];
  paused: boolean;
}) {
  // Said until it has been on screen, not until it's been picked: a cycle
  // restarted before the first render would otherwise skip it.
  const said = useRef(first === null);
  const { line, typed, advance } = useChatter(lines, !paused, (pool) =>
    !said.current && first !== null ? [first] : pool,
  );
  useEffect(() => {
    if (line !== null && line === first) said.current = true;
  }, [line, first]);
  return (
    <>
      <button
        type="button"
        aria-label={`Talk to ${PEPPER_NAME}`}
        onClick={advance}
        className="absolute inset-0 z-[2] cursor-pointer border-none bg-transparent p-0"
      />
      <SpeechBubble line={line} typed={typed} />
    </>
  );
}

/**
 * Pepper, the Band Manager, outside the Town Hall: everything weighty
 * about a band happens at her. What she says and what she offers follow
 * where the herzie stands (pepperState): her quest to found a band
 * (offered, accepted by taking a charter, turned in for the fee, or torn
 * up), a signature to withdraw, coins to give to the Town Hall, a band to
 * rename or disband.
 */
export function PepperPanel({
  level,
  herzieName,
  currency,
  band,
  onLog,
  paused,
}: {
  /** The player's herzie: its level, its name (for the name plate a tag is
   * previewed on) and its coins. */
  level: number;
  herzieName: string;
  currency: number;
  band: BandSync | null | undefined;
  onLog?: (msg: string) => void;
  paused: boolean;
}) {
  const { stage: onStage } = useHerzieStage();
  // A charter refused because the herzie left a band too recently: no
  // sync says so, only the refusal does.
  const [cooling, setCooling] = useState<{ until?: string } | null>(null);
  const membership = band?.membership ?? null;
  const state = pepperState({
    level,
    band,
    cooling:
      cooling !== null &&
      (!cooling.until || Date.parse(cooling.until) > Date.now()),
  });
  const { once, lines } = pepperLines(state, { level, membership });
  const quest = bandQuestStage(state);
  const held = heldBandQuest(band);

  // What she says first, and a count that starts her talk over with it.
  const [speech, setSpeech] = useState({ n: 0, first: once });
  const shown = useRef(state);
  /** She has already answered the move to the state that's coming. */
  const answered = useRef(false);
  useEffect(() => {
    if (shown.current === state) return;
    shown.current = state;
    if (answered.current) {
      answered.current = false;
      return;
    }
    setSpeech((s) => ({ n: s.n + 1, first: once }));
  }, [state, once]);
  const say: Say = (line, from) => {
    setSpeech((s) => ({ n: s.n + 1, first: line }));
    // The reply and the new state arrive in either order: if the state
    // hasn't moved yet, its own greeting is skipped when it does.
    if (from !== undefined && shown.current === from) answered.current = true;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="text-center text-[16px] font-bold text-[#f0503a]">
        {PEPPER_NAME}
      </div>

      {/* Staged as the others are: square on, her line at her feet. */}
      <div className="relative flex h-[190px] shrink-0 flex-col">
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
          <HerzieView
            onStage={onStage}
            bleed
            userId={PEPPER_SEED}
            stage={PEPPER_STAGE}
            zoom={0.8}
            size={5}
            cols={64}
            equipped={PEPPER_EQUIPPED}
            animate={false}
            defaultAngle={-DEFAULT_Y_ANGLE}
            draggable={false}
            paused={paused}
            ariaLabel={PEPPER_NAME}
          />
        </div>
        <Talk
          key={speech.n}
          first={speech.first}
          lines={lines}
          paused={paused}
        />
      </div>

      <div className="mt-2 flex min-h-0 flex-1 flex-col overflow-y-auto">
        {quest === "locked" || quest === "offered" ? (
          <QuestOffer
            locked={quest === "locked"}
            herzieName={herzieName}
            onNaming={() => say(PEPPER_SAYS.naming)}
            onTaken={(name) => {
              say(PEPPER_SAYS.charter, state);
              notify(BAND_QUEST.accepted, { kind: "success" });
              onLog?.(
                `Accepted "${BAND_QUEST.title}" from ${PEPPER_NAME}: the charter for "${name}"`,
              );
            }}
            onCooling={(until) => setCooling({ until })}
          />
        ) : !membership ? null : held ? (
          <QuestCard
            quest={held}
            state={state}
            currency={currency}
            say={say}
            onLog={onLog}
          />
        ) : state === "signed" ? (
          <SignedCharter charter={membership} />
        ) : (
          <Band
            band={membership}
            kingpin={state === "kingpin"}
            herzieName={herzieName}
            currency={currency}
            say={say}
            onLog={onLog}
          />
        )}
      </div>

      {state === "charter-ready" ||
      state === "member" ||
      state === "kingpin" ? (
        <CoinBalance amount={currency} />
      ) : null}
    </div>
  );
}
