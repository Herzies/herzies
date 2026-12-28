import {
  castSeqOf,
  castsBetween,
  type DuelClientOp,
  decodeSnapshot,
  EntityBuffer,
  encodeCastFrame,
  encodeStateFrame,
  nearestOnTownLand,
  parseServerMessage,
  quantizeState,
  ServerClock,
  type ServerMessage,
  TOWN_BEAT_EVERY_MS,
  TOWN_CLOSE,
  TOWN_FLAG_AFK,
  TOWN_INSTANCED_MAPS,
  TOWN_MAPS,
  TOWN_MAX_SHARDS,
  TOWN_PING,
  TOWN_PONG,
  TOWN_PROTOCOL,
  TOWN_SINGLE_SHARD,
  TOWN_TICK_MS,
  TOWN_TICKETED_MAPS,
  type TownBand,
  type TownBeat,
  type TownLand,
  type TownLook,
  type TownMapId,
  type TownPlayer,
  type TownState,
} from "@herzies/shared";
import { setMyTownBand } from "../band";

/** How long after a herzie is first heard of that its casts only set the
 * count rather than play: what came before you saw it isn't replayed. */
const SETTLE_MS = 1500;

/** A signed pass from the `town-ticket` edge function. `instance`: for a
 * map where every herzie has a room of their own (the Tower), which room
 * is theirs. */
export type TownTicket = {
  ticket: string;
  url: string;
  exp: number;
  instance?: string;
};

export type TownNetStatus =
  /** Not wanted right now (the Town isn't open). */
  | "idle"
  | "connecting"
  | "online"
  /** Lost the connection; retrying. */
  | "offline"
  /** Switched off server-side; checks again now and then. */
  | "off"
  /** The server speaks a newer protocol: the app needs updating. */
  | "outdated"
  /** This herzie joined from somewhere else (another copy of the app). */
  | "replaced";

/** Another player, as drawn. */
export type RemotePlayer = {
  id: number;
  name: string;
  look: TownLook;
  buffer: EntityBuffer;
  /** The cast count last heard from them (null: nothing yet), and casts
   * heard but not yet shown. Counted off every state as it arrives, not
   * the drawn (interpolated) one, so no cast between two draws is lost. */
  castSeq: number | null;
  pendingCasts: number;
  /** When they were first heard of (performance.now()): for a moment after,
   * their casts set where they're at rather than play (see SETTLE_MS). */
  seenAt: number;
  /** When (server time) each pending cast was made, oldest first: shown
   * as the drawn clock reaches it, so the swing starts where the body is
   * drawn, not a delay ahead of it. */
  castTimes: number[];
  /** Knocked out outside a fight (a Bard can play it back up). */
  down: boolean;
  /** A game master: a "GM" mark goes left of the name. */
  gm: boolean;
  /** The title it wears (titles.ts), over its name; null: none. */
  title: string | null;
  /** The band it's in, its tag over its name; null: none. */
  band: TownBand | null;
  /** An emote they played, not yet shown (null: none). */
  pendingEmote: string | null;
  /** The beat of their music (server time), to dance their herzie on;
   * "none" when their app hears music with no beat (their herzie sways),
   * null when it hears nothing. */
  beat: TownBeat | "none" | null;
};

/** More casts than this queued for one player are dropped: catching up
 * on a backlog would only look like a stutter. */
const MAX_PENDING_CASTS = 3;

export type TownConnectionOptions = {
  map: TownMapId;
  /** A ticket for `map`: rooms like the boss's cave need one issued for
   * them. Rejects with a reason the server gave (`sealed`, `down`) when it
   * turns the herzie away. */
  getTicket: (map: TownMapId) => Promise<TownTicket>;
  /** The boss room's fight messages (see `ServerMessage`), as they come. */
  onMessage?: (m: ServerMessage) => void;
  /** The server won't have us in this room: the cave is sealed, or we're
   * knocked out. */
  onRefused?: (why: "sealed" | "down" | "full" | "locked" | "sibling") => void;
  /** The room shut behind us (the fight ended). */
  onRoomClosed?: () => void;
  /** Where the player's herzie is now. */
  readState: () => TownState;
  /** The server refused a move: put the herzie back here. */
  onCorrect?: (x: number, z: number) => void;
  /** About to leave this room (another island, out of the Town), with the
   * socket still open: last words go now (a duel yielded). */
  onLeaving?: () => void;
  /** A snapshot stamped with the server's time `serverMs` arrived (local
   * wall time now): for clocks that outlive the room (the sky ship's). */
  onServerTime?: (serverMs: number) => void;
};

/** How often to ping; the server drops sockets silent for 45 s. */
const PING_MS = 10_000;
/** Silence after which the connection counts as dead. */
const DEAD_MS = 25_000;
/** Renew the ticket this long before it runs out. */
const RENEW_EARLY_S = 120;
/** Reconnect backoff: 1 s doubling to 30 s, randomised ("full jitter") so a
 * server restart isn't met by everyone at once. */
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;
/** After being kicked, wait at least this long. */
const KICKED_MIN_MS = 10_000;
/** With multiplayer switched off, look again this often. */
const OFF_RETRY_MS = 5 * 60_000;
/** Heading change worth sending, radians. */
const HEADING_EPSILON = 0.02;

/** The land a room has that doesn't say (an older server's): the round
 * island and its gangplank. */
function plainLand(map: TownMapId): TownLand {
  const { radius, gangplank }: TownLand = TOWN_MAPS[map];
  return { radius, gangplank };
}

/**
 * The multiplayer Town's connection: keeps a socket to the town server while
 * wanted, reports where the player's herzie is, and keeps every other
 * player's recent states for drawing.
 *
 * Framework-free. React subscribes via {@link subscribe}, which fires when
 * the status or the roster changes. Movement doesn't notify anyone: the
 * frame loop reads the buffers directly.
 */
export class TownConnection {
  status: TownNetStatus = "idle";
  /** Other players, by entity id. */
  readonly remotes = new Map<number, RemotePlayer>();
  readonly clock = new ServerClock();
  /** Our own entity id on the server. */
  you: number | null = null;
  /** Bumped on every status or roster change (for useSyncExternalStore). */
  version = 0;

  private ws: WebSocket | null = null;
  private wanted = false;
  private shard = 0;
  /** A room named by its shard (a sky ship's: shard = the ship), never
   * spilled into the next when it's full; null: first that fits. */
  private fixedShard: number | null = null;
  private attempt = 0;
  private ticket: TownTicket | null = null;
  /** The map the held ticket was issued for. */
  private ticketMap: TownMapId | null = null;
  /** The land as the room has it: the app's own, till a welcome says. */
  private land: TownLand;
  /** Where the herzie really was as it last said hello. */
  private greetedAt = { x: 0, z: 0 };
  private seq = 0;
  private castSeq = 0;
  private lastSent: TownState | null = null;
  private lastHeard = 0;
  private afk = false;
  private sendLoop: ReturnType<typeof setInterval> | null = null;
  private pingLoop: ReturnType<typeof setInterval> | null = null;
  private renewTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Your music's beat (`performance.now()` ms), and when it last went out
   * (see setBeat). */
  private beat: { at: number; ms: number } | "none" | null = null;
  private beatSentAt = Number.NEGATIVE_INFINITY;
  private beatTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();

  constructor(private opts: TownConnectionOptions) {
    this.land = TOWN_MAPS[opts.map];
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private emit() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  private setStatus(s: TownNetStatus) {
    if (this.status === s) return;
    this.status = s;
    this.emit();
  }

  /** Connect (if not already) and stay connected until {@link stop}. */
  start() {
    if (this.wanted) return;
    this.wanted = true;
    this.shard = this.fixedShard ?? 0;
    this.attempt = 0;
    // Coming back to the Town after being replaced takes the herzie back.
    if (this.status === "outdated") return;
    this.connect();
  }

  /** Move to another island's room: everyone there instead of here.
   * `shard`: that room exactly (a sky ship's deck), not the first with
   * space. */
  setMap(map: TownMapId, shard?: number) {
    if (this.opts.map === map && (shard ?? null) === this.fixedShard) return;
    this.opts = { ...this.opts, map };
    this.land = TOWN_MAPS[map];
    this.fixedShard = shard ?? null;
    this.shard = shard ?? 0;
    this.attempt = 0;
    this.clearRetry();
    this.leaving();
    this.teardown(1000, "moving");
    if (this.wanted && this.status !== "outdated") this.connect();
  }

  /** Leave the Town. */
  stop() {
    this.wanted = false;
    this.clearRetry();
    this.leaving();
    this.teardown(1000, "bye");
    if (this.status !== "outdated") this.setStatus("idle");
  }

  /** Another herzie is the one being played: out as the last one and, if we
   * were in, back in as the new one, on a ticket of its own. */
  changeHerzie() {
    const wanted = this.wanted;
    this.stop();
    this.ticket = null;
    if (wanted) this.start();
  }

  /** Last words to the room we're leaving, while they can still go. */
  private leaving() {
    if (this.status === "online") this.opts.onLeaving?.();
  }

  /** Shown dimmed to others ("away"). Sent at once. */
  setAfk(afk: boolean) {
    if (this.afk === afk) return;
    this.afk = afk;
    this.sendState(true);
  }

  /** Fetch a fresh ticket now, so others see a new outfit or name, and the
   * server a new class, level or stats (it judges casts from them). */
  async refreshLook() {
    if (!this.ws || this.status !== "online") return;
    try {
      this.ticket = await this.opts.getTicket(this.opts.map);
      this.ticketMap = this.opts.map;
      this.sendJson({ t: "ticket", ticket: this.ticket.ticket });
      this.scheduleRenew();
    } catch {
      // The next renewal will catch up.
    }
  }

  // --- Connecting -----------------------------------------------------------

  private async connect() {
    if (!this.wanted || this.ws) return;
    this.clearRetry();
    this.setStatus(this.status === "online" ? "offline" : "connecting");
    let ticket: TownTicket;
    try {
      ticket = await this.freshTicket();
    } catch (e) {
      if (!this.wanted) return;
      const refusal = (["locked", "sealed", "down", "sibling"] as const).find(
        (r) => String(e).includes(r),
      );
      if (refusal) {
        this.setStatus("offline");
        this.opts.onRefused?.(refusal);
        return;
      }
      if (String(e).includes("off")) {
        this.setStatus("off");
        this.retry(OFF_RETRY_MS);
      } else {
        this.setStatus("offline");
        this.retry(this.backoff());
      }
      return;
    }
    if (!this.wanted || this.ws) return;

    const own = TOWN_INSTANCED_MAPS.has(this.opts.map) && ticket.instance;
    const url = `${socketBase(ticket.url)}/v1/town/${this.opts.map}?shard=${this.shard}${own ? `&i=${encodeURIComponent(own)}` : ""}`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.retry(this.backoff());
      return;
    }
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.lastHeard = performance.now();
      const { x, z } = this.opts.readState();
      this.greetedAt = { x, z };
      this.sendJson({
        t: "hello",
        v: TOWN_PROTOCOL,
        ticket: ticket.ticket,
        at: this.currentState(),
      });
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.lastHeard = performance.now();
      if (typeof e.data === "string") this.onText(e.data);
      else this.onBinary(e.data as ArrayBuffer);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.onClosed(e.code, e.reason);
    };
  }

  private async freshTicket(): Promise<TownTicket> {
    const t = this.ticket;
    // The boss room reads your health off the ticket, so one is fetched
    // for every visit rather than reusing one from before you were hurt.
    if (
      t &&
      this.ticketMap === this.opts.map &&
      !TOWN_TICKETED_MAPS.has(this.opts.map) &&
      t.exp - Date.now() / 1000 > RENEW_EARLY_S
    )
      return t;
    this.ticket = await this.opts.getTicket(this.opts.map);
    this.ticketMap = this.opts.map;
    return this.ticket;
  }

  private onClosed(code: number, reason = "") {
    const wasOnline = this.status === "online";
    this.teardown();
    if (!this.wanted) return;
    switch (code) {
      case TOWN_CLOSE.outdated:
        this.setStatus("outdated");
        return;
      case TOWN_CLOSE.replaced:
        this.wanted = false;
        this.setStatus("replaced");
        return;
      case TOWN_CLOSE.full:
        // A room that is one shared fight has no next shard: it's full.
        if (
          TOWN_SINGLE_SHARD.has(this.opts.map) ||
          TOWN_INSTANCED_MAPS.has(this.opts.map) ||
          this.fixedShard !== null
        ) {
          this.setStatus("offline");
          this.opts.onRefused?.("full");
          return;
        }
        // Spill into the next shard straight away.
        this.shard = (this.shard + 1) % TOWN_MAX_SHARDS;
        this.retry(0);
        return;
      case TOWN_CLOSE.auth:
        this.ticket = null;
        break;
      case TOWN_CLOSE.sealed:
        this.ticket = null;
        this.setStatus("offline");
        this.opts.onRefused?.(
          reason === "locked"
            ? "locked"
            : reason === "down"
              ? "down"
              : "sealed",
        );
        return;
      case TOWN_CLOSE.closed:
        this.ticket = null;
        this.setStatus("offline");
        this.opts.onRoomClosed?.();
        return;
      case TOWN_CLOSE.kicked:
        this.setStatus("offline");
        this.retry(Math.max(KICKED_MIN_MS, this.backoff()));
        return;
    }
    this.setStatus("offline");
    // A connection that was working gets one quick retry first.
    this.retry(wasOnline && this.attempt === 0 ? 250 : this.backoff());
  }

  private backoff(): number {
    const cap = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** this.attempt);
    this.attempt++;
    return Math.max(250, Math.random() * cap);
  }

  private retry(ms: number) {
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, ms);
  }

  private clearRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /** Drop the socket and everything tied to it. */
  private teardown(code?: number, reason?: string) {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = null;
      if (code !== undefined && ws.readyState <= WebSocket.OPEN) {
        try {
          ws.close(code, reason);
        } catch {
          // Already closing.
        }
      }
    }
    if (this.sendLoop) clearInterval(this.sendLoop);
    if (this.pingLoop) clearInterval(this.pingLoop);
    if (this.renewTimer) clearTimeout(this.renewTimer);
    clearTimeout(this.beatTimer ?? undefined);
    this.sendLoop = this.pingLoop = this.renewTimer = this.beatTimer = null;
    this.beatSentAt = Number.NEGATIVE_INFINITY;
    this.you = null;
    // No room, no band in it: the next room says again.
    setMyTownBand(null);
    this.lastSent = null;
    this.clock.reset();
    if (this.remotes.size) {
      this.remotes.clear();
      this.emit();
    }
  }

  // --- Messages -------------------------------------------------------------

  private onText(text: string) {
    if (text === TOWN_PONG) return;
    const m = parseServerMessage(text);
    if (!m) return;
    switch (m.t) {
      case "welcome":
        if (this.misplacedBy(m.land ?? plainLand(this.opts.map))) {
          this.teardown(1000, "misplaced");
          this.retry(this.backoff());
          return;
        }
        this.you = m.you;
        // A herzie in a band is told so in a look of its own, next.
        setMyTownBand(null);
        this.attempt = 0;
        this.remotes.clear();
        for (const p of m.players) this.addRemote(p);
        // Set the clock before anything it times: a lone herzie gets no
        // snapshots to set it by, and an unset clock read the Wilds'
        // shield (in server time) as some 57 years off.
        if (m.now !== undefined) this.clock.observe(m.now, performance.now());
        else if (m.fight) this.clock.observe(m.fight.now, performance.now());
        this.opts.onMessage?.(m);
        this.setStatus("online");
        this.emit();
        this.startLoops();
        // A new room knows nothing of your music yet.
        if (this.beat) this.sendBeat();
        return;
      case "join":
        this.addRemote(m.player);
        this.emit();
        return;
      case "look": {
        const r = this.remotes.get(m.player.id);
        if (r) {
          r.name = m.player.name;
          r.look = m.player.look;
          r.down = !!m.player.down;
          r.gm = !!m.player.gm;
          r.title = m.player.title ?? null;
          r.beat = m.player.beat ?? null;
          r.band = m.player.band ?? null;
        } else if (m.player.id !== this.you) this.addRemote(m.player);
        // The player's own herzie: only its band is the room's to say
        // (the rest the app knows first).
        else setMyTownBand(m.player.band);
        this.emit();
        return;
      }
      case "leave":
        if (this.remotes.delete(m.id)) this.emit();
        return;
      case "correct":
        this.lastSent = null;
        this.opts.onCorrect?.(m.x, m.z);
        return;
      case "emote": {
        const r = this.remotes.get(m.id);
        if (r) r.pendingEmote = m.e;
        return;
      }
      case "beat": {
        const r = this.remotes.get(m.id);
        if (r) r.beat = m.beat;
        return;
      }
      default:
        // The boss room's fight.
        this.opts.onMessage?.(m);
    }
  }

  /** A sonic cast aimed at (`yaw`, `pitch`): the boss room counts it.
   * Other rooms ignore the frame. */
  sendCast(yaw: number, pitch: number) {
    if (this.status !== "online") return;
    this.castSeq = (this.castSeq + 1) & 0xffff;
    this.sendRaw(encodeCastFrame({ seq: this.castSeq, yaw, pitch }));
  }

  /** A class skill aimed at (`yaw`, `pitch`). Only the boss room runs
   * them; `seq` comes back in a refusal. */
  sendSkill(skill: string, seq: number, yaw: number, pitch: number) {
    if (this.status !== "online") return;
    this.sendJson({ t: "skill", skill, seq, yaw, pitch });
  }

  /** In the boss room, the Tower or on the Wilds: whether you're playing
   * music. */
  sendTune(on: boolean) {
    if (this.status !== "online") return;
    this.sendJson({ t: "tune", on });
  }

  /** In a fight: whether your lute heals (true) or attacks. */
  sendStance(heal: boolean) {
    if (this.status !== "online") return;
    this.sendJson({ t: "stance", heal });
  }

  /** An emote you played (emotes.ts), for the room to see. */
  sendEmote(e: string) {
    if (this.status !== "online") return;
    this.sendJson({ t: "emote", e });
  }

  /** Your music's beat (`at`: a beat's `performance.now()` time, `ms` its
   * length), "none" for music with no beat, or null with nothing heard, for
   * the room to dance your herzie on. Goes out at most every
   * TOWN_BEAT_EVERY_MS, the latest one last, and again in every room you
   * arrive in. */
  setBeat(beat: { at: number; ms: number } | "none" | null) {
    this.beat = beat;
    this.sendBeat();
  }

  private sendBeat() {
    if (this.beatTimer || this.status !== "online") return;
    const wait = this.beatSentAt + TOWN_BEAT_EVERY_MS - performance.now();
    if (wait > 0) {
      this.beatTimer = setTimeout(() => {
        this.beatTimer = null;
        this.sendBeat();
      }, wait);
      return;
    }
    const b = this.beat;
    this.sendJson({
      t: "beat",
      beat:
        b === null || b === "none"
          ? b
          : { bpm: 60000 / b.ms, at: this.clock.toServer(b.at) },
    });
    this.beatSentAt = performance.now();
  }

  /** About a duel: a challenge, an answer, a yield, a rematch. */
  sendDuel(op: DuelClientOp) {
    if (this.status !== "online") return;
    this.sendJson({ t: "duel", ...op });
  }

  /** Knocked out in a raid, and giving up (no reward). */
  sendForfeit() {
    if (this.status !== "online") return;
    this.sendJson({ t: "forfeit" });
  }

  /** On the Wilds: take the dropped card `id`. The room judges reach and
   * whose it is first; the answer is a `wildsTaken` or a `wildsRefused`.
   * False if there's no room to ask. */
  sendWildsTake(id: string): boolean {
    if (this.status !== "online") return false;
    this.sendJson({ t: "wildsTake", id });
    return true;
  }

  /** In the Tower, on a cleared floor: on to the next. */
  sendNext() {
    if (this.status !== "online") return;
    this.sendJson({ t: "next" });
  }

  /** In the Tower: open the cleared floor's chest. The room judges reach
   * and whether it's settled; it answers with the floor (no chest), and
   * the loot follows. False if there's no room to ask. */
  sendChestOpen(): boolean {
    if (this.status !== "online") return false;
    this.sendJson({ t: "chestOpen" });
    return true;
  }

  /** In the Tower: spend the climb's next pick on offer `offer` of the
   * floor's offers (its index), or skip it (null). The room answers with
   * the floor (its boons, picks and next offers). False if there's no
   * room to ask. */
  sendTowerPick(offer: number | null): boolean {
    if (this.status !== "online") return false;
    this.sendJson({ t: "towerPick", offer });
    return true;
  }

  /** Eat a consumable in a boss fight, where the room holds HP. `seq`
   * comes back in its `ate`. False if there's no room to ask. */
  sendEat(item: string, seq: number): boolean {
    if (this.status !== "online") return false;
    this.sendJson({ t: "eat", item, seq });
    return true;
  }

  private addRemote(p: TownPlayer) {
    if (p.id === this.you) return;
    const existing = this.remotes.get(p.id);
    this.remotes.set(p.id, {
      id: p.id,
      name: p.name,
      look: p.look,
      buffer: existing?.buffer ?? new EntityBuffer(),
      castSeq: existing?.castSeq ?? null,
      pendingCasts: existing?.pendingCasts ?? 0,
      seenAt: existing?.seenAt ?? performance.now(),
      castTimes: existing?.castTimes ?? [],
      down: !!p.down,
      gm: !!p.gm,
      title: p.title ?? null,
      band: p.band ?? null,
      pendingEmote: existing?.pendingEmote ?? null,
      beat: p.beat ?? null,
    });
  }

  private onBinary(data: ArrayBuffer) {
    const snap = decodeSnapshot(data);
    if (!snap) return;
    const now = performance.now();
    this.clock.observe(snap.serverTime, now);
    this.opts.onServerTime?.(snap.serverTime);
    for (const e of snap.entries) {
      if (e.id === this.you) continue;
      const r = this.remotes.get(e.id);
      if (!r) continue;
      const at = snap.serverTime - e.age;
      r.buffer.push(at, e.state);
      const seq = castSeqOf(e.state.flags);
      // Just met (you joined, or they did): whatever they did before isn't
      // played back, however the first states arrive.
      if (r.castSeq !== null && now - r.seenAt > SETTLE_MS) {
        const added = castsBetween(r.castSeq, seq);
        r.pendingCasts = Math.min(MAX_PENDING_CASTS, r.pendingCasts + added);
        for (let i = 0; i < added; i++) r.castTimes.push(at);
        if (r.castTimes.length > r.pendingCasts)
          r.castTimes.splice(0, r.castTimes.length - r.pendingCasts);
      }
      r.castSeq = seq;
    }
  }

  // --- Sending --------------------------------------------------------------

  private startLoops() {
    this.sendLoop ??= setInterval(() => this.sendState(), TOWN_TICK_MS);
    this.pingLoop ??= setInterval(() => {
      if (performance.now() - this.lastHeard > DEAD_MS) {
        // Half-open socket (sleep, network change): start over.
        this.onClosed(1006);
        return;
      }
      this.sendRaw(TOWN_PING);
    }, PING_MS);
    this.scheduleRenew();
  }

  private scheduleRenew() {
    if (this.renewTimer) clearTimeout(this.renewTimer);
    const exp = this.ticket?.exp ?? 0;
    const ms = Math.max(5_000, (exp - RENEW_EARLY_S) * 1000 - Date.now());
    this.renewTimer = setTimeout(async () => {
      this.renewTimer = null;
      try {
        this.ticket = await this.opts.getTicket(this.opts.map);
        this.ticketMap = this.opts.map;
        this.sendJson({ t: "ticket", ticket: this.ticket.ticket });
        this.scheduleRenew();
      } catch {
        // Try again shortly; the server allows a grace period.
        this.renewTimer = setTimeout(() => this.scheduleRenew(), 15_000);
      }
    }, ms);
  }

  /** Takes the room's word for its land. Whether that puts the herzie
   * somewhere else than its hello did: the room has it at the spawn, or at
   * the edge of what it had before, and it has to say hello again. */
  private misplacedBy(land: TownLand): boolean {
    const { x, z } = this.greetedAt;
    const said = nearestOnTownLand(this.land, x, z);
    const known = nearestOnTownLand(land, x, z);
    this.land = land;
    return said.x !== known.x || said.z !== known.z;
  }

  /** The herzie as the room's told of it. Out on land the room doesn't have
   * (a headland newer than the server), it's at the nearest spot it does
   * have: anywhere past that it would refuse, and put the herzie back. */
  private currentState(): TownState {
    const s = this.opts.readState();
    return quantizeState({
      ...s,
      ...nearestOnTownLand(this.land, s.x, s.z),
      flags: (s.flags & ~TOWN_FLAG_AFK) | (this.afk ? TOWN_FLAG_AFK : 0),
    });
  }

  /** Sends where the herzie is, if it changed (or `force`). */
  private sendState(force = false) {
    if (this.status !== "online") return;
    const s = this.currentState();
    const last = this.lastSent;
    if (
      !force &&
      last &&
      last.x === s.x &&
      last.z === s.z &&
      last.speed === s.speed &&
      last.flags === s.flags &&
      Math.abs(s.heading - last.heading) < HEADING_EPSILON
    )
      return;
    this.lastSent = s;
    this.seq = (this.seq + 1) & 0xffff;
    this.sendRaw(encodeStateFrame(this.seq, s));
  }

  private sendJson(m: unknown) {
    this.sendRaw(JSON.stringify(m));
  }

  private sendRaw(data: string | ArrayBuffer) {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(data);
    } catch {
      // onclose will follow.
    }
  }
}

/** The town server's address as a WebSocket URL: tolerates a bare host or
 * an http(s) URL in the server's config. */
export function socketBase(url: string): string {
  const u = url.trim().replace(/\/+$/, "");
  if (/^wss?:\/\//i.test(u)) return u;
  if (/^https:\/\//i.test(u)) return `wss://${u.slice(8)}`;
  if (/^http:\/\//i.test(u)) return `ws://${u.slice(7)}`;
  return `wss://${u}`;
}
