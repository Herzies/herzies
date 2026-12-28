/**
 * One shard of one Town map: a Durable Object every player in it is
 * connected to.
 *
 * Clients report where their herzie is; the room checks each move and, 15
 * times a second, sends everyone one snapshot of whoever moved. A quiet room
 * (nobody walking) runs no timer, and pings are answered by the runtime
 * without waking the object, so idle rooms hibernate and cost nothing.
 *
 * Hibernation drops everything in memory, so each socket carries what's
 * needed to rebuild its player (its attachment), and the constructor
 * rebuilds from those.
 */

import { DurableObject } from "cloudflare:workers";
import { parseTune, TUNE_MIN_INTERVAL_MS } from "@herzies/shared/boss-fight";
import { hasInstrument } from "@herzies/shared/classes";
import { generateCreatureParams } from "@herzies/shared/creature-params";
import { DUEL_MAPS } from "@herzies/shared/duel";
import {
  EMOTE_COOLDOWN_MS,
  emoteCooldownMs,
  isEmoteId,
} from "@herzies/shared/emotes";
import { SKILL_DEFS, skillValue } from "@herzies/shared/skills";
import { healMult } from "@herzies/shared/stats";
import { isTitleId, type TitleId } from "@herzies/shared/titles";
import {
  type BossClaim,
  decodeCastFrame,
  decodeStateFrame,
  type EatRefusal,
  encodeSnapshot,
  isTownBeat,
  isTownMapId,
  quantizeState,
  type ServerMessage,
  type SnapshotEntry,
  TOWN_BEAT_EVERY_MS,
  TOWN_CLOSE,
  TOWN_FLAG_AFK,
  TOWN_FLAG_SITTING,
  TOWN_INSTANCED_MAPS,
  TOWN_MAPS,
  TOWN_PING,
  TOWN_PONG,
  TOWN_PROTOCOL,
  TOWN_REST_MAPS,
  TOWN_ROOM_CAPACITY,
  TOWN_TICK_MS,
  TOWN_TICKET_TTL_S,
  TOWN_TICKETED_MAPS,
  TOWN_WATCH_CAPACITY,
  TOWN_WATCH_MAPS,
  TOWN_WATCHER_ID,
  type TownBand,
  type TownBeat,
  type TownLook,
  type TownMapId,
  type TownPlayer,
  type TownState,
  type TownTicketPayload,
  verifyTownTicket,
} from "@herzies/shared/town-net";
import { benchBonusHp } from "@herzies/shared/vitals";
import { type DuelEffects, type DuelPeer, DuelRuntime } from "./duel";
import { CHANNEL_SLACK, DEV_EVENT, FightRuntime, type Outbound } from "./fight";
import type { PvpTicket } from "./pvp";
import { RestMeter } from "./rest";
import {
  checkMove,
  type MoveGuard,
  newGuard,
  RateLimiter,
  startingPoint,
} from "./rules";
import { standInSeed } from "./standin";
import {
  eatInDb,
  postDuel,
  postVitals,
  reviveInDb,
  type VitalsReport,
  wildsLootDb,
} from "./vitals";
import { type WildsEffects, type WildsPeer, WildsPvpRuntime } from "./wilds";
import {
  type HuntSaved,
  type WildsLootPeer,
  WildsLootRuntime,
} from "./wilds-loot";

export type Env = {
  TOWN_ROOM: DurableObjectNamespace<TownRoom>;
  TOWN_TICKET_SECRET: string;
  /** Overrides {@link TOWN_ROOM_CAPACITY} (tests). */
  ROOM_CAPACITY?: string;
  /** Overrides {@link TOWN_WATCH_CAPACITY} (tests). */
  WATCH_CAPACITY?: string;
  /** The `town-vitals` edge function. Unset: the room reports no health. */
  TOWN_VITALS_URL?: string;
  /** Local dev only: let the boss room open without an event, with a
   * throwaway boss that is never reported. */
  DEV_BOSS?: string;
  /** Local dev only: how long the dev boss's lobby lasts, in seconds
   * (default 20). */
  DEV_BOSS_LOBBY_S?: string;
};

/** A socket must say hello this soon after connecting. */
const HELLO_TIMEOUT_MS = 5_000;
/** Clients ping every 10 s; this much silence means they're gone. */
const IDLE_TIMEOUT_MS = 45_000;
/** How often the room looks for dead sockets and expired tickets. */
const SWEEP_MS = 30_000;
/** Urgent fight reports no more often than this. */
const REPORT_FLOOR_MS = 500;
/** A closing room waits this long between tries for its last report. */
const CLOSE_RETRY_MS = 2_000;
const CLOSE_TRIES = 5;
/** Grace past a ticket's expiry for a renewal still in flight. */
const TICKET_GRACE_S = 30;
/** Ticks with nobody moving before the timer stops. */
const IDLE_TICKS = 15;
/** Messages a second per socket, and the burst allowed. */
const RATE = 30;
const BURST = 45;
/** Dropped or refused messages per sweep before a socket is kicked. */
const MAX_STRIKES = 90;
/** How often a walking herzie's position is saved to its socket. */
const MOVE_SAVE_MS = 1_000;
const MAX_TEXT = 8_192;
/** First byte of a cast frame (see `encodeCastFrame`). */
const CAST_OP = 3;

/** How old a boss-room ticket may be. Its health is as of issue. */
const FRESH_TICKET_MS = 2 * 60_000;
/** The hibernation tag a watcher's socket is accepted with. */
const WATCH_TAG = "watch";
/** Where a Wilds room keeps its Hunt Crystal over a sleep (see HuntStore). */
const HUNT_KEY = "hunt";

/** Survives hibernation on the socket itself. */
type Attachment = {
  connectedAt: number;
  map: TownMapId;
  /** The website watching: no herzie, sends nothing but pings. */
  watch?: true;
  /** An instanced map's room: whose it is (a user id). */
  instance?: string;
  /** The room's shard (from the URL): each has its own Wilds caches. */
  shard?: number;
  player?: {
    id: number;
    uid: string;
    name: string;
    look: TownLook;
    exp: number;
    state: TownState;
    maxHp?: number;
    /** Knocked out, outside a fight (from the ticket). */
    down?: boolean;
    /** The emotes it owns (from the ticket). */
    emotes?: string[];
    /** A game master (from the ticket). */
    gm?: boolean;
    /** The title it wears (from the ticket), under its name. */
    title?: TitleId;
    /** The band it's in (from the ticket), its tag over its name. */
    band?: TownBand;
    /** How it fights (from the ticket), for a duel: kept here because a
     * room that hibernates forgets the ticket. */
    st?: TownTicketPayload["st"];
    sk?: TownTicketPayload["sk"];
    lv?: number;
    cls?: string;
    /** Its Resurrect's level (0: it has none), and how much stronger its
     * heals are (its Euphony), for a resurrect outside a fight. */
    rez?: number;
    healMult?: number;
    /** Sitting on a bench since (ms), counted toward rest but not yet
     * reported: kept here because a room that hibernates forgets the rest. */
    restSince?: number | null;
    /** The made-up body watchers see it with (see standInSeed). */
    standIn?: string;
    /** Its ticket's wilds claim (the "wilds" event on when it was issued),
     * for the Wilds' loot and who's on the Wilds. */
    wilds?: TownTicketPayload["wilds"];
    /** The beat of the music it's listening to, as its app last said
     * ("none": music with no beat). */
    beat?: TownBeat | "none";
  };
};

type Session = {
  ws: WebSocket;
  att: Attachment;
  /** Absent until hello. */
  player?: NonNullable<Attachment["player"]> & {
    guard: MoveGuard;
    /** When the newest state arrived, ms. */
    receivedAt: number;
    /** Max HP from the ticket, to size the bench bonus. */
    maxHp?: number;
    /** Seated time not yet reported. */
    rest: RestMeter;
  };
  limiter: RateLimiter;
  strikes: number;
  /** When its attachment was last saved for its moves (server ms), and
   * whether a move since is unsaved: a walk is saved once a second, not
   * every tick (its whole attachment, look and all, each time). */
  movedSavedAt?: number;
  moveUnsaved?: boolean;
  /** When this socket last said what it's listening to (server ms). */
  tunedAt?: number;
  /** When it last switched its lute's stance (Date.now() ms). */
  stanceAt?: number;
  /** When it last played an emote (Date.now() ms). */
  emoteAt?: number;
  /** When it last said its music's beat (Date.now() ms). */
  beatAt?: number;
  /** When each emote was last played (ms), for the ones with their own
   * cooldown (see emoteCooldownMs). */
  emoteAtById?: Map<string, number>;
};

export class TownRoom extends DurableObject<Env> {
  private sessions = new Map<WebSocket, Session>();
  /** The website's sockets, kept apart from players' (see TOWN_WATCH_MAPS):
   * each one's attachment, for when it connected. */
  private watchers = new Map<WebSocket, Attachment>();
  /** Players who moved since the last tick. */
  private dirty = new Set<Session>();
  private ticker: ReturnType<typeof setInterval> | null = null;
  private quietTicks = 0;
  /** The boss room's fight, once someone has arrived with a boss ticket. */
  private fight: FightRuntime | null = null;
  /** Duels, in a peaceful room that has them (DUEL_MAPS). */
  private duels: DuelRuntime | null = null;
  /** Duelists whose connection dropped mid-fight, by user id: their herzie
   * stands where it was (and keeps its id) until they're back or the duel
   * is over. */
  private ghosts = new Map<string, NonNullable<Session["player"]>>();
  /** The Wilds' free-for-all, in a Wilds room. */
  private wilds: WildsPvpRuntime | null = null;
  /** The Wilds' loot (dropped cards, caches), in a Wilds room. */
  private loot: WildsLootRuntime | null = null;
  /** Resurrects being played outside a fight, by their Bard's user id. */
  private townChannels = new Map<string, TownChannel>();
  /** When each Bard's Resurrect is ready again outside a fight (server ms),
   * by user id. */
  private rezReady = new Map<string, number>();
  private reporting = false;
  /** A report was asked for (or forced) while one was in flight. */
  private reportAgain = false;
  /** When the last report went out, so urgent ones don't pile up. */
  private reportedAt = 0;
  private closeScheduled = false;
  private closeTries = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(TOWN_PING, TOWN_PONG),
    );
    const now = Date.now();
    for (const ws of ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att) {
        ws.close(TOWN_CLOSE.auth, "no session");
        continue;
      }
      if (att.watch) {
        this.watchers.set(ws, att);
        continue;
      }
      // A boss room that woke from eviction has lost its fight; its
      // players reconnect with fresh tickets and the fight resumes from them.
      if (TOWN_TICKETED_MAPS.has(att.map)) {
        ws.close(TOWN_CLOSE.auth, "room restarted");
        continue;
      }
      const session = this.session(ws, att, now);
      if (att.player) {
        session.player = {
          ...att.player,
          guard: newGuard(att.player.state.x, att.player.state.z, now, att.map),
          receivedAt: now,
          rest: new RestMeter(att.player.restSince ?? null),
        };
        // A room only sleeps with nobody hurt, down or mid-blow in its
        // free-for-all: everyone picks up at full health.
        this.wildsHere(att.map)?.adopt(wildsPeerOf(session.player), now);
        this.lootHere(att)?.claimFor(att.player.uid, att.player.wilds);
      }
    }
  }

  private session(ws: WebSocket, att: Attachment, now: number): Session {
    const s: Session = {
      ws,
      att,
      limiter: new RateLimiter(RATE, BURST, now),
      strikes: 0,
    };
    this.sessions.set(ws, s);
    return s;
  }

  private get capacity(): number {
    return Number(this.env.ROOM_CAPACITY) || TOWN_ROOM_CAPACITY;
  }

  /** The website comes to watch: everyone here as watchers see them, then
   * where they stand. From here it gets the snapshots, joins, looks and
   * leaves, and nothing else. */
  private async watch(ws: WebSocket, map: TownMapId) {
    this.ctx.acceptWebSocket(ws, [WATCH_TAG]);
    const cap = Number(this.env.WATCH_CAPACITY) || TOWN_WATCH_CAPACITY;
    if (this.ctx.getWebSockets(WATCH_TAG).length > cap) {
      this.close(ws, TOWN_CLOSE.full, "full");
      return;
    }
    const att: Attachment = { connectedAt: Date.now(), map, watch: true };
    ws.serializeAttachment(att);
    this.watchers.set(ws, att);
    await this.ensureSweep();
    // Players from before stand-ins existed get theirs now.
    const here = [...this.sessions.values()].filter((s) => s.player);
    for (const s of here) {
      const p = s.player;
      if (p && !p.standIn) {
        p.standIn = await standInSeed(p.uid, this.env.TOWN_TICKET_SECRET);
        this.persist(s);
      }
    }
    if (!this.watchers.has(ws)) return; // left while we were busy
    const players = here.flatMap((s) => (s.player ? [s.player] : []));
    this.trySend(
      ws,
      JSON.stringify({
        t: "welcome",
        you: TOWN_WATCHER_ID,
        players: players.flatMap((p) => watchedOf(p) ?? []),
        now: Date.now(),
      } satisfies ServerMessage),
    );
    if (players.length) {
      this.trySend(
        ws,
        encodeSnapshot(
          Date.now(),
          players.map((p) => ({ id: p.id, age: 0, state: p.state })),
        ),
      );
    }
  }

  async fetch(request: Request): Promise<Response> {
    const map = request.headers.get("x-town-map") ?? "";
    if (!isTownMapId(map)) return new Response("unknown map", { status: 404 });
    const { 0: client, 1: server } = new WebSocketPair();
    if (request.headers.get("x-town-watch") === "1") {
      if (!TOWN_WATCH_MAPS.has(map))
        return new Response("not watchable", { status: 400 });
      await this.watch(server, map);
      return new Response(null, { status: 101, webSocket: client });
    }
    this.ctx.acceptWebSocket(server);
    const players =
      this.ctx.getWebSockets().length -
      this.ctx.getWebSockets(WATCH_TAG).length;
    if (players > this.capacity) {
      server.close(TOWN_CLOSE.full, "full");
      return new Response(null, { status: 101, webSocket: client });
    }
    const now = Date.now();
    const instance = request.headers.get("x-town-instance") ?? undefined;
    const shard = Number(request.headers.get("x-town-shard") ?? "0");
    const att: Attachment = {
      connectedAt: now,
      map,
      instance,
      ...(Number.isInteger(shard) && shard > 0 ? { shard } : {}),
    };
    server.serializeAttachment(att);
    this.session(server, att, now);
    setTimeout(() => {
      const s = this.sessions.get(server);
      if (s && !s.player) this.drop(s, TOWN_CLOSE.auth, "no hello");
    }, HELLO_TIMEOUT_MS);
    await this.ensureSweep();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    // A watcher only pings, and the runtime answers those without us.
    if (this.watchers.has(ws)) {
      this.watchers.delete(ws);
      this.close(ws, TOWN_CLOSE.kicked, "watchers don't talk");
      return;
    }
    const s = this.sessions.get(ws);
    if (!s) {
      ws.close(TOWN_CLOSE.auth, "no session");
      return;
    }
    const now = Date.now();
    if (!s.limiter.take(now)) {
      this.strike(s);
      return;
    }
    if (typeof message === "string") {
      if (message.length > MAX_TEXT) {
        this.drop(s, TOWN_CLOSE.kicked, "too long");
        return;
      }
      let m: {
        t?: unknown;
        v?: unknown;
        ticket?: unknown;
        at?: TownState;
        skill?: unknown;
        seq?: unknown;
        yaw?: unknown;
        pitch?: unknown;
        item?: unknown;
        on?: unknown;
        heal?: unknown;
        e?: unknown;
        beat?: unknown;
        op?: unknown;
        to?: unknown;
        from?: unknown;
        yes?: unknown;
        auto?: unknown;
        id?: unknown;
        offer?: unknown;
      };
      try {
        m = JSON.parse(message);
      } catch {
        this.strike(s);
        return;
      }
      if (m?.t === "hello" && !s.player) await this.hello(s, m, now);
      else if (m?.t === "ticket" && s.player) await this.renew(s, m.ticket);
      else if (m?.t === "skill" && s.player) this.onSkill(s, m, now);
      else if (m?.t === "eat" && s.player) await this.onEat(s, m, now);
      else if (m?.t === "next" && s.player) this.onNext(s, now);
      else if (m?.t === "tune" && s.player) this.onTune(s, m.on, now);
      else if (m?.t === "stance" && s.player) this.onStance(s, m.heal);
      else if (m?.t === "forfeit" && s.player) this.onForfeit(s, now);
      else if (m?.t === "emote" && s.player) this.onEmote(s, m.e, now);
      else if (m?.t === "beat" && s.player) this.onBeat(s, m.beat, now);
      else if (m?.t === "duel" && s.player) this.onDuel(s, m, now);
      else if (m?.t === "wildsTake" && s.player) this.onWildsTake(s, m.id, now);
      else if (m?.t === "chestOpen" && s.player) this.onChestOpen(s, now);
      else if (m?.t === "towerPick" && s.player) this.onTowerPick(s, m.offer);
      else this.strike(s);
      return;
    }
    if (!s.player) {
      this.drop(s, TOWN_CLOSE.auth, "state before hello");
      return;
    }
    if (message.byteLength > 0 && new Uint8Array(message)[0] === CAST_OP) {
      this.onCast(s, message, now);
      return;
    }
    const frame = decodeStateFrame(message);
    if (!frame) {
      this.strike(s);
      return;
    }
    const p = s.player;
    // Knocked out in the cave: the body stays put (frames still on their
    // way from before the fall aren't held against the socket).
    if (this.fight?.frozen(p.uid)) return;
    let next = quantizeState(frame.state);
    // On its mark for a duel's countdown, or stunned or caught by a Cymbal
    // Trap in one (or in the Wilds, down, stunned or caught): it may turn,
    // not walk (put right without a strike: its app eases it there).
    const held =
      this.duels?.hold(p.uid, next.x, next.z, now) ??
      this.wilds?.hold(p.uid, next.x, next.z, now);
    if (held) {
      next = quantizeState({ ...next, x: held.x, z: held.z, speed: 0 });
      p.guard.x = next.x;
      p.guard.z = next.z;
      p.guard.at = now;
      if (held.correct) this.send(s, { t: "correct", x: next.x, z: next.z });
    } else {
      // Mid-fight in the Wilds too: no hop back onto the spawn to escape.
      p.guard.fight =
        !!this.duels?.dueling(p.uid) || !!this.wilds?.fighting(p.uid, now);
      if (!checkMove(p.guard, next.x, next.z, now, s.att.map)) {
        this.strike(s);
        this.send(s, { t: "correct", x: p.state.x, z: p.state.z });
        return;
      }
    }
    const wasSeated = (p.state.flags & TOWN_FLAG_SITTING) !== 0;
    p.state = next;
    p.receivedAt = now;
    const seated = (next.flags & TOWN_FLAG_SITTING) !== 0;
    p.rest.tick(seated, now);
    // Stood up: report what resting earned now, so the app's health bar
    // (which counts the bench's speed itself) agrees when it looks.
    if (wasSeated && !seated) this.flushRest(now, s);
    this.fight?.onState(p.uid, next.x, next.z, now);
    this.duels?.onState(p.uid, next.x, next.z, now);
    this.wilds?.onState(p.uid, next.x, next.z, now);
    this.dirty.add(s);
    this.startTicking();
  }

  private async hello(
    s: Session,
    m: { v?: unknown; ticket?: unknown; at?: TownState },
    now: number,
  ) {
    if (m.v !== TOWN_PROTOCOL) {
      this.drop(s, TOWN_CLOSE.outdated, "outdated");
      return;
    }
    const t = await this.verify(m.ticket);
    if (!t) {
      this.drop(s, TOWN_CLOSE.auth, "bad ticket");
      return;
    }
    const standIn = TOWN_WATCH_MAPS.has(s.att.map)
      ? await standInSeed(t.uid, this.env.TOWN_TICKET_SECRET)
      : undefined;
    if (!this.sessions.has(s.ws)) return; // closed while verifying

    // The boss room only takes tickets issued while the cave is open and
    // the herzie is on its feet.
    const ticketed = TOWN_TICKETED_MAPS.has(s.att.map);
    if (ticketed && !this.admit(s, t, now)) return;

    // A duelist whose connection dropped mid-fight, back in time: it's
    // still standing where it was, under its id.
    const ghost = this.ghosts.get(t.uid);
    this.ghosts.delete(t.uid);
    let id: number | undefined = ghost?.id;
    // The same herzie again (a reconnect, or a second copy of the app):
    // the new socket takes over the old one's place and id, so others see
    // it carry on rather than leave and come back.
    for (const other of this.sessions.values()) {
      if (other !== s && other.player?.uid === t.uid) {
        id = other.player.id;
        this.sessions.delete(other.ws);
        this.dirty.delete(other);
        // The fight hears it leave like any other, so the copy coming in
        // is judged a rejoin (no healing back from its ticket, no breather).
        for (const o of this.fight?.leave(t.uid, now) ?? []) this.dispatch(o);
        this.close(other.ws, TOWN_CLOSE.replaced, "replaced");
      }
    }
    const replacing = id !== undefined;
    id ??= this.freeId();

    // A knocked-out herzie lies where it fell: a reconnect can't carry its
    // body over to a Bard.
    const asked = startingPoint(s.att.map, m.at?.x, m.at?.z);
    const kept =
      this.fight?.rejoinAt(t.uid, asked, now) ??
      (ghost ? { x: ghost.state.x, z: ghost.state.z } : null);
    const at = kept ?? asked;
    const state = quantizeState({
      x: at.x,
      z: at.z,
      heading: Number.isFinite(m.at?.heading) ? (m.at?.heading as number) : 0,
      speed: 0,
      flags: 0,
    });
    // The Wilds' loot hears of this ticket's event first: a cache it brings
    // out is told to everyone here already, and to the newcomer in its
    // snapshot below.
    const loot = this.lootHere(s.att);
    if (loot) {
      loot.claimFor(t.uid, t.wilds);
      void loot.step(now);
    }
    const band = bandOf(t.g);
    s.player = {
      id,
      uid: t.uid,
      name: t.name,
      look: t.look,
      exp: t.exp,
      state,
      guard: newGuard(state.x, state.z, now, s.att.map),
      receivedAt: now,
      maxHp: t.hp?.maxHp,
      rest: new RestMeter(),
      standIn,
      emotes: t.em,
      ...(t.gm ? { gm: true } : {}),
      ...(isTitleId(t.ti) ? { title: t.ti } : {}),
      ...(band ? { band } : {}),
      st: t.st,
      sk: t.sk,
      lv: t.lv,
      cls: t.cls,
      ...(t.wilds ? { wilds: t.wilds } : {}),
      ...townVitalsOf(t, !!this.fight),
    };
    const duels = this.duelsHere(s.att.map);
    this.persist(s);
    const fp = this.fight?.join(t.uid, id, t, state, now);
    // Arriving after the lock: onto the roster, the boss grows to fit.
    if (fp && !replacing) this.fight?.lateJoin(t.uid);

    // Everyone else here, a dropped duelist's standing herzie too.
    const others = [
      ...[...this.sessions.values()].flatMap((o) =>
        o !== s && o.player ? [o.player] : [],
      ),
      ...this.ghosts.values(),
    ];
    const running = duels?.states() ?? [];
    this.send(s, {
      t: "welcome",
      you: id,
      players: others.map(playerOf),
      now,
      land: TOWN_MAPS[s.att.map],
      fight: this.fight?.state(now, t.uid),
      ...(running.length ? { duels: running } : {}),
    });
    // A welcome lists everyone else, so the newcomer's own band as the
    // room holds it (which its band-mates' green tags go by) comes as its
    // own look. Older apps ignore a look of themselves.
    if (band) this.send(s, { t: "look", player: playerOf(s.player) });
    if (loot) this.send(s, loot.snapshot(now));
    if (fp) {
      // Everyone else sees the newcomer's health bar.
      this.broadcast({ t: "hp", id, hp: fp.hp, maxHp: fp.maxHp }, s);
      if (fp.down) this.send(s, { t: "down" });
      // Put back where the fight has it (where it fell, or where it was).
      if (kept) this.send(s, { t: "correct", x: state.x, z: state.z });
    }
    if (ghost) this.send(s, { t: "correct", x: state.x, z: state.z });
    if (others.length) {
      s.ws.send(
        encodeSnapshot(
          now,
          others.map((p) => ({ id: p.id, age: 0, state: p.state })),
        ),
      );
    }
    const me = playerOf(s.player);
    this.broadcast(
      replacing ? { t: "look", player: me } : { t: "join", player: me },
      s,
    );
    if (duels) this.applyDuel(duels.back(t.uid, now));
    // The free-for-all: everyone's standing to the newcomer, and its own
    // (protected a moment, or as it left) to everyone.
    const wilds = this.wildsHere(s.att.map);
    if (wilds) this.applyWilds(wilds.join(wildsPeerOf(s.player), now));
    this.dirty.add(s);
    this.startTicking();
    this.log(replacing ? "rejoin" : "join", s);
  }

  /** A fresh ticket: keeps the session alive and may change the look. */
  private async renew(s: Session, ticket: unknown) {
    const t = await this.verify(ticket);
    const p = s.player;
    if (!p || !this.sessions.has(s.ws)) return;
    if (!t || t.uid !== p.uid) {
      this.drop(s, TOWN_CLOSE.auth, "bad renewal");
      return;
    }
    const title = isTitleId(t.ti) ? t.ti : undefined;
    // Joined, left, or the tag renamed.
    const band = bandOf(t.g);
    const changed =
      t.name !== p.name ||
      JSON.stringify(t.look) !== JSON.stringify(p.look) ||
      !!t.gm !== !!p.gm ||
      title !== p.title ||
      band?.id !== p.band?.id ||
      band?.tag !== p.band?.tag;
    p.exp = t.exp;
    p.maxHp = t.hp?.maxHp;
    const wasDown = !!p.down;
    Object.assign(p, townVitalsOf(t, !!this.fight));
    const downChanged = wasDown !== !!p.down;
    for (const o of this.fight?.renew(p.uid, t) ?? []) this.dispatch(o);
    p.name = t.name;
    p.look = t.look;
    p.emotes = t.em;
    p.gm = !!t.gm;
    p.title = title;
    p.band = band;
    // For the next duel: one under way keeps what it started with. The
    // Wilds' fights go on with the new one, and with its band as it is
    // now: who it can hurt, and who it can help.
    p.st = t.st;
    p.sk = t.sk;
    p.lv = t.lv;
    p.cls = t.cls;
    if (this.wilds)
      this.applyWilds(this.wilds.renew(p.uid, wildsPeerOf(p), Date.now()));
    // The event it's on the Wilds for (none once it's over).
    p.wilds = t.wilds;
    this.loot?.claimFor(p.uid, t.wilds);
    this.persist(s);
    if (changed || downChanged)
      this.broadcast({ t: "look", player: playerOf(p) });
  }

  private verify(ticket: unknown): Promise<TownTicketPayload | null> {
    if (typeof ticket !== "string") return Promise.resolve(null);
    return verifyTownTicket(ticket, this.env.TOWN_TICKET_SECRET);
  }

  async webSocketClose(ws: WebSocket, code: number) {
    this.watchers.delete(ws);
    const s = this.sessions.get(ws);
    if (s) this.leave(s, `closed ${code}`);
    this.close(ws, 1000, "bye");
  }

  async webSocketError(ws: WebSocket) {
    this.watchers.delete(ws);
    const s = this.sessions.get(ws);
    if (s) this.leave(s, "error");
  }

  /** Looks for sockets that went silent, never said hello, or let their
   * ticket lapse; and forgives old strikes. */
  async alarm() {
    const now = Date.now();
    this.saveMoves();
    for (const [ws, att] of [...this.watchers]) {
      const pinged =
        this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
      if (now - Math.max(pinged, att.connectedAt) > IDLE_TIMEOUT_MS) {
        this.watchers.delete(ws);
        this.close(ws, TOWN_CLOSE.idle, "idle");
      }
    }
    for (const s of [...this.sessions.values()]) {
      s.strikes = 0;
      if (!s.player) {
        if (now - s.att.connectedAt > HELLO_TIMEOUT_MS)
          this.drop(s, TOWN_CLOSE.auth, "no hello");
        continue;
      }
      const pinged =
        this.ctx.getWebSocketAutoResponseTimestamp(s.ws)?.getTime() ?? 0;
      const seen = Math.max(pinged, s.player.receivedAt, s.att.connectedAt);
      if (now - seen > IDLE_TIMEOUT_MS) this.drop(s, TOWN_CLOSE.idle, "idle");
      else if (s.player.exp + TICKET_GRACE_S < now / 1000)
        this.drop(s, TOWN_CLOSE.auth, "ticket expired");
    }
    // The Wilds: drops past their life go back, takedowns the database
    // missed are asked again, and who's here gets the listening bonus.
    if (this.loot) {
      void this.loot.sweep(now);
      if (this.loot.live) this.startTicking();
    }
    this.flushRest(now, undefined, this.loot?.presence(now) ?? undefined);
    const closes = this.fight?.closesAt;
    if (closes !== null && closes !== undefined && now >= closes) {
      this.closeRoom(now);
      return;
    }
    if (this.ctx.getWebSockets().length || this.fight?.running) {
      const next =
        closes && closes > now
          ? Math.min(now + SWEEP_MS, closes)
          : now + SWEEP_MS;
      await this.ctx.storage.setAlarm(next);
    }
  }

  /** Tell `town-vitals` how long each herzie sat on a bench, so resting
   * earns its extra health (only in peaceful maps, and only while the
   * ticket says how much health the herzie has); and, from the sweep, who's
   * on the Wilds (`wilds`). */
  private flushRest(
    now: number,
    only?: Session,
    wilds?: VitalsReport["wilds"],
  ) {
    const rest: { uid: string; bonus: number }[] = [];
    for (const s of only ? [only] : this.sessions.values()) {
      const p = s.player;
      if (!p) continue;
      p.rest.tick((p.state.flags & TOWN_FLAG_SITTING) !== 0, now);
      const seconds = p.rest.take();
      // Still seated: its stretch now starts here. Saved, so a room that
      // hibernates before the next flush neither loses nor repeats it.
      if (p.rest.since !== null) this.persist(s);
      if (!p.maxHp || !TOWN_REST_MAPS.has(s.att.map)) continue;
      const bonus = benchBonusHp(p.maxHp, seconds);
      if (bonus >= 0.5) rest.push({ uid: p.uid, bonus });
    }
    if (rest.length || wilds)
      void postVitals(this.env, {
        action: "report",
        ...(rest.length ? { rest } : {}),
        ...(wilds ? { wilds } : {}),
      });
  }

  private async ensureSweep() {
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS);
  }

  private startTicking() {
    this.quietTicks = 0;
    this.ticker ??= setInterval(() => this.tick(), TOWN_TICK_MS);
  }

  private tick() {
    if (this.fight) this.runFight(Date.now());
    if (this.townChannels.size) this.stepTownChannels(Date.now());
    if (this.duels?.live) this.applyDuel(this.duels.step(Date.now()));
    if (this.wilds?.live) this.applyWilds(this.wilds.step(Date.now()));
    void this.loot?.step(Date.now());
    if (
      this.dirty.size === 0 &&
      !this.fight &&
      !this.townChannels.size &&
      !this.duels?.live &&
      !this.wilds?.live &&
      !this.loot?.live
    ) {
      if (++this.quietTicks >= IDLE_TICKS && this.ticker) {
        clearInterval(this.ticker);
        this.ticker = null;
        // Going quiet (and maybe to sleep): where everyone stopped is saved.
        this.saveMoves();
      }
      return;
    }
    this.quietTicks = 0;
    const now = Date.now();
    if (this.dirty.size === 0) return;
    const entries: SnapshotEntry[] = [];
    for (const s of this.dirty) {
      if (!s.player) continue;
      entries.push({
        id: s.player.id,
        age: now - s.player.receivedAt,
        state: s.player.state,
      });
      if (now - (s.movedSavedAt ?? Number.NEGATIVE_INFINITY) >= MOVE_SAVE_MS) {
        s.movedSavedAt = now;
        s.moveUnsaved = false;
        this.persist(s);
      } else s.moveUnsaved = true;
    }
    this.dirty.clear();
    if (!entries.length) return;
    const frame = encodeSnapshot(now, entries);
    for (const s of this.sessions.values()) {
      if (s.player) this.trySend(s.ws, frame);
    }
    for (const ws of this.watchers.keys()) this.trySend(ws, frame);
  }

  private leave(s: Session, why: string) {
    this.sessions.delete(s.ws);
    this.dirty.delete(s);
    if (s.player) {
      this.flushRest(Date.now(), s);
      if (this.fight) {
        for (const o of this.fight.leave(s.player.uid, Date.now()))
          this.dispatch(o);
        this.maybeReport(Date.now(), true);
        // An empty room keeps ticking while a fight is on: the grace, the
        // wipe and the reports run without anyone watching.
        if (
          !this.fight.running &&
          ![...this.sessions.values()].some((o) => o.player) &&
          this.ticker
        ) {
          clearInterval(this.ticker);
          this.ticker = null;
        }
      }
      // A duelist dropping out mid-fight stays standing (still in the
      // duel) for a while: the room only says it left once that's over.
      if (this.duels) {
        const e = this.duels.gone(s.player.uid, Date.now());
        if (this.duels.holds(s.player.uid))
          this.ghosts.set(s.player.uid, s.player);
        this.applyDuel(e);
      }
      // Leaving the Wilds mid-fight counts as being taken down (its card
      // drops all the same).
      if (this.wilds)
        this.applyWilds(this.wilds.gone(s.player.uid, Date.now()));
      this.loot?.leave(s.player.uid);
      if (!this.ghosts.has(s.player.uid))
        this.broadcast({ t: "leave", id: s.player.id });
      this.log("leave", s, why);
    }
  }

  private drop(s: Session, code: number, reason: string) {
    this.leave(s, reason);
    this.close(s.ws, code, reason);
  }

  private strike(s: Session) {
    if (++s.strikes > MAX_STRIKES) this.drop(s, TOWN_CLOSE.kicked, "abuse");
  }

  private freeId(): number {
    const used = new Set<number>();
    for (const s of this.sessions.values()) if (s.player) used.add(s.player.id);
    for (const g of this.ghosts.values()) used.add(g.id);
    let id = 1;
    while (used.has(id)) id++;
    return id;
  }

  /** Whether the boss room lets this ticket in. Starts the fight from the
   * ticket's boss claim if none is running. In the lobby anyone on their
   * feet comes in; once the roster locks, only those in it (down or not). */
  private admit(s: Session, t: TownTicketPayload, now: number): boolean {
    if (s.att.map === "tower") return this.admitTower(s, t, now);
    let claim: BossClaim | undefined = t.boss;
    if (!claim && this.env.DEV_BOSS) {
      const lobby = Number(this.env.DEV_BOSS_LOBBY_S ?? 20);
      claim = {
        event: DEV_EVENT,
        until: now / 1000 + 3_600,
        hp: 20_000,
        maxHp: 20_000,
        starts: now / 1000 + (Number.isFinite(lobby) ? lobby : 20),
        hpPerPlayer: 10_000,
      };
    }
    if (!claim || claim.until * 1000 <= now) {
      this.drop(s, TOWN_CLOSE.sealed, "sealed");
      return false;
    }
    // The ticket carries health as of when it was issued: for the boss room
    // that has to be recent, or a ticket from before a hit could heal you.
    const issued = (t.exp - TOWN_TICKET_TTL_S) * 1000;
    if (now - issued > FRESH_TICKET_MS) {
      this.drop(s, TOWN_CLOSE.auth, "stale ticket");
      return false;
    }
    const down = !!t.hp?.down || (!!t.hp && t.hp.hp <= 0);
    // A new boss after the last one's fight is over (or abandoned): start
    // fresh rather than turn it away.
    const old = this.fight;
    if (
      old &&
      claim.event !== old.eventId &&
      (!old.open || ![...this.sessions.values()].some((o) => o.player))
    ) {
      this.fight = null;
      this.closeScheduled = false;
    }
    if (!this.fight) {
      // A downed herzie may only start the room back up for a locked fight
      // it's in (a room that restarted while it waited for a Bard).
      if (down && !claim.locked?.roster.includes(t.uid)) {
        this.drop(s, TOWN_CLOSE.sealed, "down");
        return false;
      }
      this.fight = new FightRuntime(claim, now);
      if (!this.env.TOWN_VITALS_URL && claim.event !== DEV_EVENT) {
        // The fight will look fine and save nothing: say so, loudly.
        console.error(
          JSON.stringify({
            event: "misconfigured",
            detail: "TOWN_VITALS_URL is not set: this fight will not be saved",
            boss: claim.event,
          }),
        );
      }
    }
    if (claim.event !== this.fight.eventId) {
      // Another boss's: this room is done.
      this.drop(s, TOWN_CLOSE.closed, "closed");
      return false;
    }
    // An empty lobby stopped ticking before its start: lock it now, with
    // whoever was in it, so those coming back are let in as its roster.
    if (this.fight.lockDue(now)) this.runFight(now);
    const verdict = this.fight.mayJoin(t.uid, down, now);
    if (verdict === "ok") return true;
    if (verdict === "closed") this.drop(s, TOWN_CLOSE.closed, "closed");
    else this.drop(s, TOWN_CLOSE.sealed, verdict);
    return false;
  }

  /** Whether this Tower room lets the ticket in: it's this herzie's own
   * room, a Tower event is on, and they're on their feet. Starts their
   * floor from the ticket's claim if none is running. */
  private admitTower(s: Session, t: TownTicketPayload, now: number): boolean {
    if (!TOWN_INSTANCED_MAPS.has(s.att.map) || s.att.instance !== t.uid) {
      this.drop(s, TOWN_CLOSE.sealed, "not your room");
      return false;
    }
    let claim = t.tower;
    if (!claim && this.env.DEV_BOSS)
      claim = { event: DEV_EVENT, until: now / 1000 + 3_600, floor: 1 };
    if (!claim || claim.until * 1000 <= now) {
      this.drop(s, TOWN_CLOSE.sealed, "sealed");
      return false;
    }
    const issued = (t.exp - TOWN_TICKET_TTL_S) * 1000;
    if (now - issued > FRESH_TICKET_MS) {
      this.drop(s, TOWN_CLOSE.auth, "stale ticket");
      return false;
    }
    if (t.hp?.down || (t.hp && t.hp.hp <= 0)) {
      this.drop(s, TOWN_CLOSE.sealed, "down");
      return false;
    }
    // Another event's Tower, one that ended, or a climb started over (the
    // Tower Guard's reset): start over.
    if (
      this.fight &&
      (claim.event !== this.fight.eventId ||
        !this.fight.open ||
        (claim.climb !== undefined && claim.climb !== this.fight.climbNo))
    ) {
      this.fight = null;
      this.closeScheduled = false;
    }
    if (!this.fight) {
      const { radius, spawn } = TOWN_MAPS.tower;
      this.fight = FightRuntime.tower(
        claim,
        t.uid,
        t.lv ?? 1,
        { radius, entry: spawn },
        now,
      );
    }
    return true;
  }

  /** On to the next Tower floor (the client walked through the far
   * portal); the herzie starts it back at the spawn. */
  private onNext(s: Session, now: number) {
    const p = s.player;
    if (!p || !this.fight?.tower) {
      this.strike(s);
      return;
    }
    // The move back to the start: the one jump onto the spawn a fight
    // allows (checkMove). Frames still on their way from the far portal
    // pass as ordinary walking.
    const moved = this.fight.next(p.uid, now);
    if (moved.length) p.guard.respawn = true;
    for (const o of moved) this.dispatch(o);
  }

  /** E by the Tower's chest: the fight opens it if they're close enough
   * once it's landed (too soon or too far is lag, not a cheat). */
  private onChestOpen(s: Session, now: number) {
    const p = s.player;
    if (!p || !this.fight?.tower) {
      this.strike(s);
      return;
    }
    for (const o of this.fight.chestOpen(p.uid, now)) this.dispatch(o);
  }

  /** A Tower pick: an offer's index, or null to skip. One the climb hasn't
   * earned, or an index past the offers, is just ignored (a second click
   * on the last pick, offers moved on); one that isn't an index or null is
   * struck. */
  private onTowerPick(s: Session, offer: unknown) {
    const p = s.player;
    if (
      !p ||
      !this.fight?.tower ||
      (offer !== null && !Number.isInteger(offer))
    ) {
      this.strike(s);
      return;
    }
    for (const o of this.fight.towerPick(p.uid, offer as number | null))
      this.dispatch(o);
  }

  private onCast(s: Session, message: ArrayBuffer, now: number) {
    const cast = decodeCastFrame(message);
    const p = s.player;
    if (!cast || !p) {
      this.strike(s);
      return;
    }
    if (this.fight) {
      const result = this.fight.cast(p.uid, cast.yaw, cast.pitch, now);
      if (result === "cooldown") this.strike(s);
      return;
    }
    if (this.duels?.dueling(p.uid)) {
      const result = this.duels.cast(p.uid, cast.yaw, cast.pitch, now);
      if (result === "cooldown") this.strike(s);
      return;
    }
    // The Wilds: anyone may be hurt (the runtime says who, and from where).
    if (this.wilds) {
      const { result, out } = this.wilds.cast(p.uid, cast.yaw, cast.pitch, now);
      if (result === "cooldown") this.strike(s);
      this.applyWilds({ out, place: [], downs: [] });
      return;
    }
    // Casts are only judged in a fight; the last ones of a duel that just
    // ended are still arriving, though, and aren't held against it.
    if (!this.duels?.justEnded(p.uid, now)) this.strike(s);
  }

  /** A class skill. Only fights run them (the boss room's, the Tower's, a
   * duel's, the Wilds'); anywhere else they're the client's own practice
   * (no effect, no XP), so they're dropped without a strike. */
  private onSkill(
    s: Session,
    m: { skill?: unknown; seq?: unknown; yaw?: unknown; pitch?: unknown },
    now: number,
  ) {
    const p = s.player;
    if (!p) return;
    const yaw = Number(m.yaw);
    const pitch = Number(m.pitch);
    const seq = Number(m.seq);
    if (
      typeof m.skill !== "string" ||
      !Number.isFinite(yaw) ||
      !Number.isFinite(pitch) ||
      !Number.isInteger(seq)
    ) {
      this.strike(s);
      return;
    }
    const judged = this.fight
      ? this.fight.skill(p.uid, m.skill, yaw, pitch, now)
      : this.duels?.dueling(p.uid)
        ? this.duels.skill(p.uid, m.skill, yaw, pitch, now)
        : (this.wilds?.skill(p.uid, m.skill, yaw, pitch, now) ?? null);
    if (!judged) {
      this.townSkill(s, m.skill, seq, yaw, now);
      return;
    }
    const { result, readyAt, reason, out } = judged;
    for (const o of out) this.dispatch(o);
    // A Rimshot winding up, discs on their way: the Wilds' clock runs.
    if (this.wilds?.live) this.startTicking();
    if (result === "used" || result === "ignored") return;
    // Refused: say when it's ready (and why, if it's something the player
    // can act on), so the client puts its cooldown right.
    this.send(s, {
      t: "skillDenied",
      skill: m.skill,
      seq,
      readyAt,
      ...(reason ? { reason } : {}),
    });
    if (result === "cooldown" || result === "unknown") this.strike(s);
  }

  /** A skill outside a fight: only a Bard's Resurrect does anything here
   * (the rest need a fight to act on), on the nearest herzie that's down
   * within its reach. It's played for its channel, then the database brings
   * the herzie back; moving away cancels it, and costs no cooldown. */
  private townSkill(
    s: Session,
    skill: string,
    seq: number,
    yaw: number,
    now: number,
  ) {
    const p = s.player;
    if (!p || skill !== "resurrect" || !p.rez) return;
    if (this.townChannels.has(p.uid)) return;
    // Resurrect is a Bard's, played on the lute.
    if (!hasInstrument("bard", p.look.equipped?.main_hand)) {
      this.send(s, {
        t: "skillDenied",
        skill,
        seq,
        readyAt: 0,
        reason: "instrument",
      });
      return;
    }
    const def = SKILL_DEFS.resurrect;
    const ready = this.rezReady.get(p.uid) ?? 0;
    if (now < ready) {
      this.send(s, { t: "skillDenied", skill, seq, readyAt: ready });
      return;
    }
    let target: Session | null = null;
    let best = def.radius ?? 0;
    for (const o of this.sessions.values()) {
      if (o === s || !o.player?.down) continue;
      const d = Math.hypot(
        o.player.state.x - p.state.x,
        o.player.state.z - p.state.z,
      );
      if (d <= best) {
        best = d;
        target = o;
      }
    }
    if (!target?.player) {
      this.send(s, {
        t: "skillDenied",
        skill,
        seq,
        readyAt: 0,
        reason: "no-target",
      });
      return;
    }
    const until = now + (def.channelMs ?? 0);
    this.townChannels.set(p.uid, {
      by: s.ws,
      target: target.ws,
      until,
      x: p.state.x,
      z: p.state.z,
      level: p.rez,
    });
    this.broadcast({
      t: "skill",
      by: p.id,
      skill,
      level: p.rez,
      x: p.state.x,
      z: p.state.z,
      yaw,
    });
    this.broadcast({ t: "channel", by: p.id, target: target.player.id, until });
    this.startTicking();
  }

  /** Resurrects outside a fight: cancelled if the Bard moved or either of
   * them left (or the herzie got up by itself); landed once played. */
  private stepTownChannels(now: number) {
    for (const [uid, c] of this.townChannels) {
      const bard = this.sessions.get(c.by)?.player;
      const target = this.sessions.get(c.target)?.player;
      const ok =
        !!bard &&
        !!target?.down &&
        Math.hypot(bard.state.x - c.x, bard.state.z - c.z) <= CHANNEL_SLACK;
      if (!ok) {
        this.townChannels.delete(uid);
        if (bard)
          this.broadcast({ t: "channel", by: bard.id, target: null, until: 0 });
        continue;
      }
      if (now < c.until) continue;
      this.townChannels.delete(uid);
      void this.townRevive(c, bard, target, now);
    }
  }

  /** A resurrect outside a fight landed: the database brings the herzie
   * back (it alone knows its health here), then everyone sees it stand. */
  private async townRevive(
    c: TownChannel,
    bard: NonNullable<Session["player"]>,
    target: NonNullable<Session["player"]>,
    now: number,
  ) {
    const maxHp = target.maxHp ?? 0;
    const share = skillValue("resurrect", c.level) * (bard.healMult ?? 1);
    const hp = Math.max(1, Math.min(maxHp, Math.round(maxHp * share)));
    const ok = await reviveInDb(this.env, target.uid, hp);
    if (!ok || !this.sessions.has(c.target)) {
      if (this.sessions.has(c.by))
        this.broadcast({ t: "channel", by: bard.id, target: null, until: 0 });
      return;
    }
    this.rezReady.set(bard.uid, now + SKILL_DEFS.resurrect.cooldownMs);
    target.down = false;
    const ts = this.sessions.get(c.target);
    if (ts) {
      this.persist(ts);
      this.log("revive", ts, bard.uid);
    }
    this.broadcast({ t: "revived", id: target.id, by: bard.id });
    this.broadcast({ t: "hp", id: target.id, hp, maxHp });
    this.broadcast({ t: "look", player: playerOf(target) });
  }

  /** Whether a herzie is playing music: in a fight, for the in-tune bonus
   * (the boss room and the Tower care); on the Wilds, for the Hunt Crystal
   * (it fills with listening). Elsewhere it's dropped. Faster than a person
   * presses play and pause is a strike. */
  private onTune(s: Session, on: unknown, now: number) {
    const p = s.player;
    const loot = this.fight ? null : this.lootHere(s.att);
    if (!p || (!this.fight && !loot)) return;
    const playing = parseTune(on);
    if (playing === null) {
      this.strike(s);
      return;
    }
    if (s.tunedAt !== undefined && now - s.tunedAt < TUNE_MIN_INTERVAL_MS) {
      this.strike(s);
      return;
    }
    s.tunedAt = now;
    if (this.fight) this.fight.tune(p.uid, playing, now);
    else if (loot) {
      loot.tune(p.uid, playing, now);
      // Filling: watched every tick (it overflows into a cache on one).
      if (loot.live) this.startTicking();
    }
  }

  /** A Bard's lute stance: heal bolts or attacks. Only a fight cares (the
   * boss room's, the Tower's, and the Wilds', where a band's Bard heals
   * its band-mates); elsewhere (the Town's practice) it's the client's
   * own. */
  private onStance(s: Session, heal: unknown) {
    const p = s.player;
    const judge = this.fight ?? this.wilds;
    if (!p || !judge) return;
    if (typeof heal !== "boolean") {
      this.strike(s);
      return;
    }
    // Faster than a key is pressed: dropped (it goes out to everyone).
    const now = Date.now();
    if (s.stanceAt !== undefined && now - s.stanceAt < 100) return;
    s.stanceAt = now;
    for (const o of judge.stance(p.uid, heal)) this.dispatch(o);
  }

  /** An emote, for everyone in the room (and the website's watchers) to
   * see. Only one the ticket says it owns; one a click's spam would send
   * faster than EMOTE_COOLDOWN_MS is dropped. */
  private onEmote(s: Session, e: unknown, now: number) {
    const p = s.player;
    if (!p) return;
    if (!isEmoteId(e)) {
      this.strike(s);
      return;
    }
    if (!p.emotes?.includes(e)) return;
    if (s.emoteAt !== undefined && now - s.emoteAt < EMOTE_COOLDOWN_MS - 250)
      return;
    const last = s.emoteAtById?.get(e);
    if (last !== undefined && now - last < emoteCooldownMs(e) - 250) return;
    s.emoteAt = now;
    (s.emoteAtById ??= new Map()).set(e, now);
    this.broadcast({ t: "emote", id: p.id, e }, s);
  }

  /** The beat of the music it's listening to, for everyone here to see its
   * herzie dance on, and kept for whoever arrives later (playerOf). One
   * sooner than TOWN_BEAT_EVERY_MS after the last is dropped: the app
   * waits that long between them. */
  private onBeat(s: Session, beat: unknown, now: number) {
    const p = s.player;
    if (!p) return;
    if (beat !== null && beat !== "none" && !isTownBeat(beat)) {
      this.strike(s);
      return;
    }
    if (s.beatAt !== undefined && now - s.beatAt < TOWN_BEAT_EVERY_MS - 100)
      return;
    s.beatAt = now;
    p.beat =
      beat === null
        ? undefined
        : beat === "none"
          ? beat
          : { bpm: beat.bpm, at: beat.at };
    this.broadcast({ t: "beat", id: p.id, beat: p.beat ?? null }, s);
  }

  /** Knocked out in a raid, and giving up. */
  private onForfeit(s: Session, now: number) {
    const p = s.player;
    if (!p || !this.fight?.boss) return;
    for (const o of this.fight.forfeit(p.uid, now)) this.dispatch(o);
    this.maybeReport(now, true);
  }

  /** A consumable eaten in a fight, where this room holds HP: the database
   * uses up the copy, then the fight heals. Anywhere else the client eats
   * through the API, so an `eat` here is just told no. */
  private async onEat(
    s: Session,
    m: { item?: unknown; seq?: unknown },
    now: number,
  ) {
    const p = s.player;
    const seq = Number(m.seq);
    if (!p || typeof m.item !== "string" || !Number.isInteger(seq)) {
      this.strike(s);
      return;
    }
    const item = m.item;
    const refuse = (reason: EatRefusal) =>
      this.send(s, { t: "ate", seq, item, ok: false, reason });
    const fight = this.fight;
    if (!fight) return refuse("not-here");
    const no = fight.tryEat(p.uid, now);
    if (no) {
      if (no === "cooldown") this.strike(s);
      return refuse(no);
    }
    const reply = await eatInDb(this.env, p.uid, item);
    if (!reply?.ok) {
      const reason = reply?.reason;
      return refuse(
        reason === "none-left" || reason === "not-consumable"
          ? reason
          : "failed",
      );
    }
    // The fight (or the herzie in it) may be gone after the await.
    for (const o of this.fight?.eat(p.uid, reply.heal) ?? []) this.dispatch(o);
    this.send(s, { t: "ate", seq, item, ok: true, heal: reply.heal });
  }

  /** Step the fight and tell everyone what happened. */
  private runFight(now: number) {
    const fight = this.fight;
    if (!fight) return;
    const out = fight.step(now);
    for (const o of out) this.dispatch(o);
    if (fight.closesAt !== null && !this.closeScheduled) {
      this.closeScheduled = true;
      void this.ctx.storage.setAlarm(fight.closesAt);
      console.log(
        JSON.stringify({
          event: "fight-over",
          why: fight.closeWhy,
          boss: fight.eventId,
        }),
      );
    }
    this.maybeReport(now);
  }

  /** This room's duels, if it's a peaceful room on a map that has them
   * (made on first use: a room that woke from hibernation has none yet). */
  private duelsHere(map: TownMapId): DuelRuntime | null {
    if (!DUEL_MAPS.has(map) || this.fight) return null;
    this.duels ??= new DuelRuntime(
      map,
      this.ctx.id.name ?? `${map}:${this.ctx.id.toString()}`,
      {
        byUid: (uid) => this.peerWhere((p) => p.uid === uid),
        byId: (id) => this.peerWhere((p) => p.id === id),
      },
    );
    return this.duels;
  }

  /** This room's free-for-all, if it's a Wilds room (made on first use). */
  private wildsHere(map: TownMapId): WildsPvpRuntime | null {
    if (map !== "wilds" || this.fight) return null;
    this.wilds ??= new WildsPvpRuntime();
    return this.wilds;
  }

  /** This room's loot, if it's a Wilds room (made on first use; a room
   * that woke from hibernation starts with nothing lying about). */
  private lootHere(att: Attachment): WildsLootRuntime | null {
    if (att.map !== "wilds" || this.fight) return null;
    this.loot ??= new WildsLootRuntime({
      shard: att.shard ?? 0,
      db: wildsLootDb(this.env),
      peer: (uid) => {
        for (const s of this.sessions.values())
          if (s.player?.uid === uid) return this.lootPeer(s.player);
        return null;
      },
      here: () => this.lootPeers(),
      emit: (o) => this.dispatch(o),
      store: {
        load: () => this.ctx.storage.kv.get<HuntSaved>(HUNT_KEY),
        save: (h) => this.ctx.storage.kv.put(HUNT_KEY, h),
      },
    });
    return this.loot;
  }

  /** A herzie here as the Wilds' loot sees it. */
  private lootPeer(p: NonNullable<Session["player"]>): WildsLootPeer {
    return {
      id: p.id,
      name: p.name,
      x: p.state.x,
      z: p.state.z,
      down: !!this.wilds?.isDown(p.uid),
      ...(p.band ? { band: p.band } : {}),
    };
  }

  /** Every herzie on a socket here, by user id (who might be holding the
   * cache). */
  private *lootPeers(): Generator<[string, WildsLootPeer]> {
    for (const s of this.sessions.values())
      if (s.player) yield [s.player.uid, this.lootPeer(s.player)];
  }

  /** Reaching for a dropped card on the Wilds. Anywhere else it's a
   * strike. (A cache is held, not asked for: the loot's `step` watches.) */
  private onWildsTake(s: Session, id: unknown, now: number) {
    const p = s.player;
    const loot = this.lootHere(s.att);
    if (!p || !loot || typeof id !== "string" || id.length > 128) {
      this.strike(s);
      return;
    }
    void loot.take(p.uid, id, now);
  }

  /** The herzie on a socket here that `match` picks, as a duel sees it. */
  private peerWhere(
    match: (p: NonNullable<Session["player"]>) => boolean,
  ): DuelPeer | null {
    for (const s of this.sessions.values()) {
      const p = s.player;
      if (!p || !match(p)) continue;
      return {
        uid: p.uid,
        id: p.id,
        x: p.state.x,
        z: p.state.z,
        away: !!p.down || (p.state.flags & TOWN_FLAG_AFK) !== 0,
        combat: combatOf(p),
      };
    }
    return null;
  }

  /** A duel op: a challenge, its answer, giving up, a rematch. */
  private onDuel(
    s: Session,
    m: {
      op?: unknown;
      to?: unknown;
      from?: unknown;
      yes?: unknown;
      auto?: unknown;
    },
    now: number,
  ) {
    const p = s.player;
    if (!p) return;
    const duels = this.duelsHere(s.att.map);
    if (m.op === "ask" && Number.isInteger(m.to)) {
      const to = m.to as number;
      if (duels) this.applyDuel(duels.ask(p.uid, to, now));
      else this.send(s, { t: "duelNo", with: to, why: "here" });
    } else if (
      m.op === "answer" &&
      Number.isInteger(m.from) &&
      typeof m.yes === "boolean" &&
      (m.auto === undefined || typeof m.auto === "boolean")
    ) {
      if (duels)
        this.applyDuel(
          duels.answer(p.uid, m.from as number, m.yes, m.auto === true, now),
        );
    } else if (m.op === "cancel") {
      if (duels) this.applyDuel(duels.cancel(p.uid));
    } else if (m.op === "yield") {
      if (duels) this.applyDuel(duels.yield(p.uid, now));
    } else if (m.op === "rematch") {
      if (duels) this.applyDuel(duels.rematch(p.uid, now));
    } else this.strike(s);
  }

  /** Carry out what the duels said: tell whom, put duelists on their
   * marks, report finished duels, and let go of dropped duelists whose
   * duel is over. */
  private applyDuel(e: DuelEffects) {
    const now = Date.now();
    for (const o of e.out) this.dispatch(o);
    // Its app eases it there; a fight's rules from here (see MoveGuard).
    for (const at of e.place) this.putAt(at, true, now);
    for (const r of e.results) {
      void postDuel(this.env, r);
      console.log(
        JSON.stringify({
          event: "duel",
          id: r.id,
          why: r.why,
          ms: r.ms,
          winner: r.winner,
          credited: r.credited,
        }),
      );
    }
    for (const [uid, g] of this.ghosts) {
      if (this.duels?.holds(uid)) continue;
      this.ghosts.delete(uid);
      this.broadcast({ t: "leave", id: g.id });
    }
    if (this.duels?.live) this.startTicking();
  }

  /** Carry out what the free-for-all said: tell whom, stand those getting
   * up on the camp's spawn, and drop a card for each herzie taken down. */
  private applyWilds(e: WildsEffects) {
    const now = Date.now();
    for (const o of e.out) this.dispatch(o);
    for (const at of e.place) this.putAt(at, false, now);
    for (const d of e.downs) void this.loot?.takedown(d, now);
    if (this.wilds?.live || this.loot?.live) this.startTicking();
  }

  /** Move a herzie the room put somewhere (a duel's mark, the Wilds'
   * spawn), with its move guard from there (a fight's rules: `fight`),
   * and tell it. */
  private putAt(
    at: { uid: string; x: number; z: number },
    fight: boolean,
    now: number,
  ) {
    const s = [...this.sessions.values()].find((o) => o.player?.uid === at.uid);
    const p = s?.player;
    if (!s || !p) return;
    p.state = quantizeState({ ...p.state, x: at.x, z: at.z, speed: 0 });
    p.guard = {
      ...newGuard(p.state.x, p.state.z, now, s.att.map),
      ...(fight ? { fight: true } : {}),
    };
    p.receivedAt = now;
    this.send(s, { t: "correct", x: p.state.x, z: p.state.z });
    this.dirty.add(s);
  }

  private dispatch(o: Outbound) {
    if (o.to === "all") {
      this.broadcast(o.msg);
      return;
    }
    const uid = o.to.uid;
    for (const s of this.sessions.values())
      if (s.player?.uid === uid) this.send(s, o.msg);
  }

  /** Send the fight's health and boss damage to `town-vitals`, one request
   * at a time; a failed one is retried by the next report unchanged. */
  private maybeReport(now: number, force = false) {
    const fight = this.fight;
    if (!fight) return;
    if (this.reporting) {
      if (force) this.reportAgain = true;
      return;
    }
    // Urgent reports (a hit) at most twice a second; a forced one (a leave,
    // the close, a down or a wipe) goes at once.
    if (!force && now - this.reportedAt < REPORT_FLOOR_MS) return;
    const report = fight.report(now, force);
    if (!report) return;
    if (
      !report.hp.length &&
      !report.boss &&
      !report.skills &&
      !report.results &&
      !report.tower &&
      !report.lock &&
      !report.joins &&
      !report.revived &&
      !report.out &&
      !report.wipe
    )
      return;
    this.reporting = true;
    this.reportedAt = now;
    void postVitals(this.env, { action: "report", ...report })
      .then((reply) => {
        if (!reply) return;
        const outs = fight.reported(report, reply.raid);
        // The room may have moved on to another fight (the Tower's next
        // event) while this was out: this one's news isn't for its players.
        if (this.fight !== fight) return;
        for (const o of outs) this.dispatch(o);
        const loot = reply.boss?.loot;
        if (loot) for (const o of fight.loot(loot)) this.dispatch(o);
        const levels = reply.skills?.levels;
        if (levels) for (const o of fight.skillUps(levels)) this.dispatch(o);
        if (report.results && reply.results)
          for (const o of fight.results(reply.results)) this.dispatch(o);
        if (report.tower && reply.tower?.drops)
          for (const o of fight.towerLoot(reply.tower, report.tower))
            this.dispatch(o);
      })
      .finally(() => {
        this.reporting = false;
        if (this.reportAgain) {
          this.reportAgain = false;
          this.maybeReport(Date.now(), true);
        }
      });
  }

  /** Shut the room: the fight ended. Everyone goes back to town. */
  private closeRoom(now: number) {
    // Its last report must land (the last hits, the wipe, the log): keep
    // the fight until it has, retrying from the alarm a few times.
    const fight = this.fight;
    if (
      fight?.unreported &&
      fight.reportable &&
      this.env.TOWN_VITALS_URL &&
      this.closeTries < CLOSE_TRIES
    ) {
      this.closeTries++;
      this.maybeReport(now, true);
      void this.ctx.storage.setAlarm(now + CLOSE_RETRY_MS);
      for (const s of [...this.sessions.values()]) {
        this.leave(s, "room closed");
        this.close(s.ws, TOWN_CLOSE.closed, "closed");
      }
      return;
    }
    this.closeTries = 0;
    this.maybeReport(now, true);
    for (const s of [...this.sessions.values()]) {
      this.leave(s, "room closed");
      this.close(s.ws, TOWN_CLOSE.closed, "closed");
    }
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
    // Done with this fight (its last report is on its way); the next boss
    // gets a fresh room.
    this.fight = null;
    this.closeScheduled = false;
  }

  /** Save every move not yet saved (see Session.movedSavedAt). */
  private saveMoves() {
    for (const s of this.sessions.values()) {
      if (!s.moveUnsaved) continue;
      s.moveUnsaved = false;
      s.movedSavedAt = Date.now();
      this.persist(s);
    }
  }

  private persist(s: Session) {
    const p = s.player;
    if (p) {
      s.att.player = {
        id: p.id,
        uid: p.uid,
        name: p.name,
        look: p.look,
        exp: p.exp,
        state: p.state,
        maxHp: p.maxHp,
        // Knocked out, and what a resurrect of theirs can do: lost to a
        // hibernation otherwise, so nobody could revive them (or be).
        down: p.down,
        rez: p.rez,
        healMult: p.healMult,
        restSince: p.rest.since,
        standIn: p.standIn,
        // From the ticket, and forgotten in a hibernation otherwise.
        emotes: p.emotes,
        ...(p.gm ? { gm: true } : {}),
        ...(p.title ? { title: p.title } : {}),
        ...(p.band ? { band: p.band } : {}),
        // How it fights, for its next duel.
        st: p.st,
        sk: p.sk,
        lv: p.lv,
        cls: p.cls,
        // The event it's on the Wilds for, for the loot after a sleep.
        ...(p.wilds ? { wilds: p.wilds } : {}),
      };
    }
    try {
      s.ws.serializeAttachment(s.att);
    } catch {
      // Socket already closed.
    }
  }

  private send(s: Session, m: ServerMessage) {
    this.trySend(s.ws, JSON.stringify(m));
  }

  private broadcast(m: ServerMessage, except?: Session) {
    const text = JSON.stringify(m);
    for (const s of this.sessions.values())
      if (s !== except && s.player) this.trySend(s.ws, text);
    if (this.watchers.size) this.tellWatchers(m);
  }

  /** Who comes, goes and changes clothes, as watchers see them: without
   * names or friend codes (see watchedOf). Nothing else a room says reaches
   * them. */
  private tellWatchers(m: ServerMessage) {
    let out: ServerMessage | null = null;
    if (m.t === "leave" || m.t === "emote") out = m;
    else if (m.t === "join" || m.t === "look") {
      const id = m.player.id;
      const p = [...this.sessions.values()].find(
        (s) => s.player?.id === id,
      )?.player;
      const player = p && watchedOf({ ...p, down: m.player.down });
      if (player) out = { t: m.t, player };
    }
    if (!out) return;
    const text = JSON.stringify(out);
    for (const ws of this.watchers.keys()) this.trySend(ws, text);
  }

  private trySend(ws: WebSocket, data: string | ArrayBuffer) {
    try {
      ws.send(data);
    } catch {
      // Closing; webSocketClose will clean up.
    }
  }

  private close(ws: WebSocket, code: number, reason: string) {
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  private log(event: string, s: Session, detail?: string) {
    console.log(
      JSON.stringify({
        event,
        map: s.att.map,
        id: s.player?.id,
        uid: s.player?.uid,
        detail,
        players: [...this.sessions.values()].filter((o) => o.player).length,
      }),
    );
  }
}

function playerOf(p: {
  id: number;
  name: string;
  look: TownLook;
  down?: boolean;
  gm?: boolean;
  title?: string;
  beat?: TownBeat | "none";
  band?: TownBand;
}): TownPlayer {
  return {
    id: p.id,
    name: p.name,
    look: p.look,
    ...(p.down ? { down: true as const } : {}),
    ...(p.gm ? { gm: true as const } : {}),
    ...(p.title ? { title: p.title } : {}),
    ...(p.beat ? { beat: p.beat } : {}),
    ...(p.band ? { band: p.band } : {}),
  };
}

/** The band a ticket carries, if it's one: an id of sane length and a tag
 * of two or three capitals and digits (band.ts). Anything else is dropped
 * (the herzie reads as in no band) rather than shown to the room. */
function bandOf(g: unknown): TownBand | undefined {
  if (!g || typeof g !== "object") return undefined;
  const { id, tag } = g as { id?: unknown; tag?: unknown };
  if (typeof id !== "string" || id.length < 1 || id.length > 64)
    return undefined;
  if (typeof tag !== "string" || !/^[A-Z0-9]{2,3}$/.test(tag)) return undefined;
  return { id, tag };
}

/** A player as watchers see it: no name, its own body and gear, but under
 * a stand-in seed, since the real seed is its friend code (see
 * standInSeed). Null until it has a stand-in. */
function watchedOf(p: {
  id: number;
  look: TownLook;
  standIn?: string;
  down?: boolean;
}): TownPlayer | null {
  if (!p.standIn) return null;
  return {
    id: p.id,
    name: "",
    look: {
      seed: p.standIn,
      stage: p.look.stage,
      equipped: p.look.equipped,
      body: generateCreatureParams(p.look.seed),
    },
    ...(p.down ? { down: true as const } : {}),
  };
}

/** A resurrect being played outside a fight. */
type TownChannel = {
  /** The Bard's socket and the herzie it's bringing back. */
  by: WebSocket;
  target: WebSocket;
  until: number;
  /** Where the Bard stood when it began (moving away cancels it). */
  x: number;
  z: number;
  level: number;
};

/** How a player fights, from its ticket (kept on its socket). */
function combatOf(p: {
  look: TownLook;
  st?: TownTicketPayload["st"];
  sk?: TownTicketPayload["sk"];
  lv?: number;
  cls?: string;
}): PvpTicket {
  return { look: p.look, st: p.st, sk: p.sk, lv: p.lv, cls: p.cls };
}

/** A player as the Wilds' free-for-all takes it in: how it fights and
 * its band, both as its newest ticket has them. */
function wildsPeerOf(p: NonNullable<Attachment["player"]>): WildsPeer {
  return {
    uid: p.uid,
    id: p.id,
    name: p.name,
    x: p.state.x,
    z: p.state.z,
    combat: combatOf(p),
    ...(p.band ? { band: p.band } : {}),
  };
}

/** What a ticket says matters for a resurrect outside a fight: whether the
 * herzie is down (in a fight, the fight keeps that), its Resurrect's
 * level and its heals' strength. */
function townVitalsOf(
  t: TownTicketPayload,
  inFight: boolean,
): { down: boolean; rez: number; healMult: number } {
  const rez = t.sk?.find(([id]) => id === "resurrect")?.[1] ?? 0;
  return {
    down: !inFight && !!t.hp?.down,
    rez: Number.isFinite(rez) ? Math.max(0, rez) : 0,
    healMult: healMult(t.st?.[6] ?? 0),
  };
}
