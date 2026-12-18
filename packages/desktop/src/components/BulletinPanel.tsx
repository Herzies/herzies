import { type GameEvent, visitorName, WILDS_EVENT_TYPE } from "@herzies/shared";
import { VisitorIcon } from "./icons/VisitorIcon";
import { List } from "./List";
import { useWildsService } from "./town/airship/service";
import { VISITOR_THEMES } from "./VisitorRowTheme";

/** What kind of thing each event is, as the board's notes say it. */
const KIND: Record<string, string> = {
  song_hunt: "Song hunt",
  merchant: "Visiting merchant",
  treat_trader: "Treat trading",
  boss_fight: "Boss fight",
  tower: "Monthly climb",
  wilds: "Sofia III sails from the Sky Dock",
  secret_track: "Secret track",
};

/** The board's own colour, as the Town's map paints it. */
const BOARD_COLOUR = "#f2e3b8";

/** Further off than this, a weekday alone doesn't say which one. */
const WEEK_MS = 6 * 24 * 3_600_000;

function left(ms: number): string {
  const hours = Math.floor(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h`;
  return `${Math.max(1, Math.floor(ms / 60_000))}m`;
}

/** "Thu 20:00" within the week, "1 Jan 00:00" past it, in the reader's own
 * time. */
function when(at: number, now: number): string {
  return new Date(at).toLocaleString(
    undefined,
    at - now > WEEK_MS
      ? { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }
      : { weekday: "short", hour: "2-digit", minute: "2-digit" },
  );
}

/** The screen an on-now note opens: the visitor's own (null: nothing to
 * open, e.g. the Tower or the Wilds, which are places). Same keys as the
 * Town's cards. */
function openKeyOf(e: GameEvent): string | null {
  if (e.type === "song_hunt") return "song_hunt";
  if (
    e.type === "boss_fight" ||
    e.type === "merchant" ||
    e.type === "treat_trader"
  )
    return e.id;
  return null;
}

/**
 * The Town's bulletin board, up close: what's on now and what's coming in
 * the next seven days, one pinned note each, soonest first. Laid out like
 * the NPCs' windows: its name on top, then the list.
 */
export function BulletinPanel({
  week,
  onOpen,
}: {
  week: readonly GameEvent[];
  /** Opens an on-now visitor's screen. */
  onOpen: (key: string) => void;
}) {
  const now = Date.now();
  const ongoing = week.filter((e) => new Date(e.startsAt).getTime() <= now);
  const coming = week.filter((e) => new Date(e.startsAt).getTime() > now);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div
        className="text-center text-[16px] font-bold"
        style={{ color: BOARD_COLOUR }}
      >
        Bulletin board
      </div>
      <List className="min-h-0 flex-1">
        <Section title="On now" empty="Nothing on right now.">
          {ongoing.map((e) => {
            const key = openKeyOf(e);
            return (
              <Note
                key={e.id}
                event={e}
                now={now}
                onOpen={key ? () => onOpen(key) : undefined}
              />
            );
          })}
        </Section>
        <Section title="This week" empty="Nothing else pinned up this week.">
          {coming.map((e) => (
            <Note key={e.id} event={e} now={now} upcoming />
          ))}
        </Section>
      </List>
    </div>
  );
}

function Section({
  title,
  empty,
  children,
}: {
  title: string;
  empty: string;
  children: React.ReactNode[];
}) {
  return (
    <section className="mb-3">
      <h3 className="mb-0.5 flex justify-between border-b border-white/15 pb-1 text-[10px] tracking-wider text-text-dim uppercase">
        <span>{title}</span>
        {children.length > 0 ? <span>{children.length}</span> : null}
      </h3>
      {children.length === 0 ? (
        <div className="px-1 py-1.5 text-ui-sm text-text-dim">{empty}</div>
      ) : (
        <div className="flex flex-col">{children}</div>
      )}
    </section>
  );
}

const ROW =
  "flex w-full items-center gap-2 border-b border-white/15 px-1 py-1.5 text-left last:border-b-0";

/** One pinned note: who or what, its kind, and when. On now it's in the
 * visitor's own colours, idling; still to come it's grey and still, as
 * the Town shows a visitor who's away. */
function Note({
  event,
  now,
  upcoming = false,
  onOpen,
}: {
  event: GameEvent;
  now: number;
  upcoming?: boolean;
  onOpen?: () => void;
}) {
  const accent = upcoming ? undefined : VISITOR_THEMES[event.type]?.accent;
  const name = visitorName(event.type, event.title);
  const kind =
    event.type === WILDS_EVENT_TYPE && !upcoming ? (
      <WildsKind />
    ) : (
      KIND[event.type]
    );
  const at = new Date(upcoming ? event.startsAt : event.endsAt).getTime();
  const body = (
    <>
      {/* A fixed slot, so names line up under one another whether or not
          there's anything to draw (a secret track). */}
      <span className="flex h-7 w-7 shrink-0 items-center justify-center">
        <VisitorIcon
          type={event.type}
          seed={event.id}
          inTown={!upcoming}
          className="h-7 w-7"
        />
      </span>
      <div className="min-w-0 flex-1">
        <div
          className="truncate text-ui text-text"
          style={accent ? { color: accent } : undefined}
        >
          {name}
        </div>
        {kind && kind !== name ? (
          <div className="truncate text-ui-sm text-text-dim">{kind}</div>
        ) : null}
      </div>
      <div className="shrink-0 text-right text-ui-sm tabular-nums">
        <div className="text-text">
          {upcoming ? `in ${left(at - now)}` : `${left(at - now)} left`}
        </div>
        <div className="text-text-dim">
          {upcoming ? when(at, now) : `until ${when(at, now)}`}
        </div>
      </div>
      {onOpen ? (
        <span
          aria-hidden="true"
          className="shrink-0 text-ui text-text-dim transition-colors group-hover:text-text"
        >
          ›
        </span>
      ) : null}
    </>
  );
  if (!onOpen) return <div className={ROW}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={`Visit ${name}`}
      className={`group ${ROW} cursor-pointer bg-transparent transition-colors hover:bg-white/5`}
    >
      {body}
    </button>
  );
}

/** "every 2 minutes", "every 100 s": how often Sofia III leaves each dock. */
function departsEvery(ms: number): string {
  const sec = Math.round(ms / 1000);
  if (sec % 60 === 0) return `every ${sec / 60} minutes`;
  return `every ${sec} s`;
}

/** An on-now Wilds note's second line: how often Sofia III goes, from the
 * timetable it runs on. */
function WildsKind() {
  const service = useWildsService();
  return service
    ? `Sofia III leaves the Sky Dock ${departsEvery(service.departEveryMs)}`
    : KIND[WILDS_EVENT_TYPE];
}
