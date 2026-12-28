import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockAdmin, responseJson } from "@/__tests__/helpers";

vi.mock("@/lib/auth", () => ({
  authenticateRequest: vi.fn(),
  isAuthError: (r: unknown) => r instanceof Response,
}));

vi.mock("@/lib/supabase-admin", () => ({
  createAdminClient: vi.fn(),
}));

import { authenticateRequest } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase-admin";
import { GET } from "./route";

const mockAuth = vi.mocked(authenticateRequest);
const mockAdmin = vi.mocked(createAdminClient);

type Profile = {
  friendCode: string;
  globalRank?: number;
  globalTotal?: number;
  topArtists: { name: string; plays: number }[];
  lastPlayed: { title: string } | null;
  nowPlaying: { title: string } | null;
  isListening?: boolean;
  listeningHidden?: boolean;
  band?: { name: string; tag: string; xp: number; role: string };
};

function getRequest(codes: string): Request {
  return new Request(
    `http://localhost/api/lookup?codes=${encodeURIComponent(codes)}`,
    { headers: { Authorization: "Bearer valid-token" } },
  );
}

/**
 * The caller (HERZ-ME) is friends with HERZ-FRIEND only. HERZ-STRANGER is a
 * non-friend whose listening data must stay private. `friendShares: false`
 * turns HERZ-FRIEND's "Share what you're listening to" setting off.
 */
function adminWithTwoHerzies({
  friendShares = true,
  friendSyncedAt = new Date().toISOString(),
} = {}) {
  const admin = createMockAdmin(
    {},
    {
      top_artists_for_users: {
        data: [
          { user_id: "user-friend", artist_name: "Boards", plays: 9 },
          { user_id: "user-friend", artist_name: "Aphex", plays: 4 },
        ],
      },
      last_played_for_users: {
        data: [
          {
            user_id: "user-friend",
            track_name: "Roygbiv",
            artist_name: "Boards",
            listened_at: "2026-09-14T00:00:00Z",
            album_art_url: null,
          },
        ],
      },
      herzie_ranks: {
        data: [
          { user_id: "user-friend", global_rank: 2, global_total: 26 },
          { user_id: "user-stranger", global_rank: 7, global_total: 26 },
        ],
      },
      // The stranger is in a founded band; the friend is in none.
      bands_of: {
        data: [
          {
            user_id: "user-stranger",
            band_id: "band-1",
            band: {
              name: "Night Owls",
              tag: "OWL",
              xp: 12000,
              role: "rookie",
            },
          },
        ],
      },
    },
  );

  const originalFrom = admin.from;
  let herzieCalls = 0;
  admin.from = vi.fn((table: string) => {
    if (table !== "herzies") return originalFrom(table);
    herzieCalls++;
    const chain = originalFrom("__e__") as Record<string, unknown>;
    chain.then =
      herzieCalls === 1
        ? (resolve: (v: unknown) => void) =>
            resolve({
              data: { friend_code: "HERZ-ME", friend_codes: ["HERZ-FRIEND"] },
              error: null,
            })
        : (resolve: (v: unknown) => void) =>
            resolve({
              data: [
                {
                  user_id: "user-friend",
                  name: "Friendly",
                  friend_code: "HERZ-FRIEND",
                  stage: 3,
                  level: 5,
                  currency: 10,
                  appearance: null,
                  equipped: null,
                  now_playing: { title: "Roygbiv", artist: "Boards" },
                  last_synced_at: friendSyncedAt,
                  share_listening: friendShares,
                },
                {
                  user_id: "user-stranger",
                  name: "Stranger",
                  friend_code: "HERZ-STRANGER",
                  stage: 2,
                  level: 3,
                  currency: 0,
                  appearance: null,
                  equipped: null,
                  now_playing: { title: "Secret", artist: "Nobody" },
                  last_synced_at: new Date().toISOString(),
                  share_listening: true,
                },
              ],
              error: null,
            });
    return chain;
  }) as typeof admin.from;

  return admin;
}

/** Same fixture data, but shaped for the ?code= branch's .single() call. */
function singleHerzieAdmin(
  friendCode: string,
  userId: string,
  shareListening = true,
) {
  const admin = adminWithTwoHerzies();
  const originalFrom = admin.from;
  let herzieCalls = 0;
  admin.from = vi.fn((table: string) => {
    if (table !== "herzies") return originalFrom(table);
    herzieCalls++;
    if (herzieCalls === 1) return originalFrom(table);
    const chain = originalFrom("__e__") as Record<string, unknown>;
    chain.then = (resolve: (v: unknown) => void) =>
      resolve({
        data: {
          user_id: userId,
          name: "Someone",
          friend_code: friendCode,
          stage: 3,
          level: 5,
          currency: 0,
          appearance: null,
          equipped: null,
          now_playing: null,
          share_listening: shareListening,
        },
        error: null,
      });
    return chain;
  }) as typeof admin.from;
  return admin;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/lookup", () => {
  it("returns 401 when unauthenticated", async () => {
    mockAuth.mockResolvedValue(
      NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    );
    const res = await GET(getRequest("HERZ-FRIEND"));
    expect(res.status).toBe(401);
  });

  it("returns listening data for friends and withholds it from strangers", async () => {
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-me" });
    mockAdmin.mockReturnValue(adminWithTwoHerzies() as never);

    const res = await GET(getRequest("HERZ-FRIEND,HERZ-STRANGER"));
    const { herzies } = (await responseJson(res)) as { herzies: Profile[] };

    const friend = herzies.find((h) => h.friendCode === "HERZ-FRIEND");
    const stranger = herzies.find((h) => h.friendCode === "HERZ-STRANGER");

    expect(friend?.topArtists).toEqual([
      { name: "Boards", plays: 9 },
      { name: "Aphex", plays: 4 },
    ]);
    expect(friend?.lastPlayed?.title).toBe("Roygbiv");
    expect(friend?.nowPlaying?.title).toBe("Roygbiv");

    expect(stranger?.topArtists).toEqual([]);
    expect(stranger?.lastPlayed).toBeNull();
    expect(stranger?.nowPlaying).toBeNull();
  });

  it("drops a now playing left over from an app that stopped syncing", async () => {
    // The computer slept (or the app quit) mid-song: no stop was ever sent,
    // so the row still names the song, but it hasn't synced in hours.
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-me" });
    const hoursAgo = new Date(Date.now() - 5 * 60 * 60_000).toISOString();
    mockAdmin.mockReturnValue(
      adminWithTwoHerzies({ friendSyncedAt: hoursAgo }) as never,
    );

    const res = await GET(getRequest("HERZ-FRIEND"));
    const { herzies } = (await responseJson(res)) as { herzies: Profile[] };
    const friend = herzies.find((h) => h.friendCode === "HERZ-FRIEND");
    expect(friend?.nowPlaying).toBeNull();
    // What they last played is history, not presence: still shown.
    expect(friend?.lastPlayed?.title).toBe("Roygbiv");
  });

  it("doesn't tell friends a private herzie is listening once it's stopped syncing", async () => {
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-me" });
    const hoursAgo = new Date(Date.now() - 5 * 60 * 60_000).toISOString();
    mockAdmin.mockReturnValue(
      adminWithTwoHerzies({
        friendShares: false,
        friendSyncedAt: hoursAgo,
      }) as never,
    );

    const res = await GET(getRequest("HERZ-FRIEND"));
    const { herzies } = (await responseJson(res)) as { herzies: Profile[] };
    const friend = herzies.find((h) => h.friendCode === "HERZ-FRIEND");
    expect(friend?.isListening).toBe(false);
  });

  it("never asks the database for a stranger's listening history", async () => {
    // Stronger than the response check above: a non-friend's user_id must not
    // even reach the listening RPCs, which are service-role and do no
    // visibility check of their own.
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-me" });
    const admin = adminWithTwoHerzies();
    mockAdmin.mockReturnValue(admin as never);

    await GET(getRequest("HERZ-FRIEND,HERZ-STRANGER"));

    for (const rpc of ["top_artists_for_users", "last_played_for_users"]) {
      const call = admin.rpc.mock.calls.find(([name]) => name === rpc);
      expect(call?.[1]).toMatchObject({ p_user_ids: ["user-friend"] });
    }
  });

  it("tells friends only whether a private herzie is listening, not to what", async () => {
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-me" });
    const admin = adminWithTwoHerzies({ friendShares: false });
    mockAdmin.mockReturnValue(admin as never);

    const res = await GET(getRequest("HERZ-FRIEND,HERZ-STRANGER"));
    const { herzies } = (await responseJson(res)) as { herzies: Profile[] };

    const friend = herzies.find((h) => h.friendCode === "HERZ-FRIEND");
    expect(friend).toMatchObject({
      nowPlaying: null,
      lastPlayed: null,
      topArtists: [],
      isListening: true,
      listeningHidden: true,
    });

    // Strangers get no presence either way — that's a friends-only signal.
    const stranger = herzies.find((h) => h.friendCode === "HERZ-STRANGER");
    expect(stranger?.isListening).toBeUndefined();
    expect(stranger?.listeningHidden).toBeUndefined();

    // And the private friend's history is never even queried.
    for (const rpc of ["top_artists_for_users", "last_played_for_users"]) {
      expect(admin.rpc.mock.calls.some(([name]) => name === rpc)).toBe(false);
    }
  });

  it("still shows a private herzie its own listening", async () => {
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-me" });
    const admin = singleHerzieAdmin("HERZ-ME", "user-me", false);
    mockAdmin.mockReturnValue(admin as never);

    const res = await GET(
      new Request("http://localhost/api/lookup?code=HERZ-ME", {
        headers: { Authorization: "Bearer valid-token" },
      }),
    );
    const { herzie } = (await responseJson(res)) as { herzie: Profile };

    const called = admin.rpc.mock.calls.map(([name]) => name);
    expect(called).toContain("top_artists_for_users");
    expect(called).toContain("last_played_for_users");
    expect(herzie.listeningHidden).toBeUndefined();
  });

  it("resolves rank per herzie rather than applying one to all", async () => {
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-me" });
    mockAdmin.mockReturnValue(adminWithTwoHerzies() as never);

    const res = await GET(getRequest("HERZ-FRIEND,HERZ-STRANGER"));
    const { herzies } = (await responseJson(res)) as { herzies: Profile[] };

    expect(herzies.find((h) => h.friendCode === "HERZ-FRIEND")).toMatchObject({
      globalRank: 2,
      globalTotal: 26,
    });
    expect(herzies.find((h) => h.friendCode === "HERZ-STRANGER")).toMatchObject(
      {
        globalRank: 7,
        globalTotal: 26,
      },
    );
  });

  it("makes one round trip per RPC regardless of herzie count", async () => {
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-me" });
    const admin = adminWithTwoHerzies();
    mockAdmin.mockReturnValue(admin as never);

    await GET(getRequest("HERZ-FRIEND,HERZ-STRANGER"));

    // Two herzies, four RPCs (the three for listening and rank, and their
    // bands) — not 4xN. No Good Eye Sniper equipped, so
    // count_song_hunt_wins is not called at all.
    expect(admin.rpc).toHaveBeenCalledTimes(4);
  });

  it("shows a herzie's band to a stranger, and none for a herzie without one", async () => {
    // The band is game data, not listening data: the caller isn't friends
    // with HERZ-STRANGER and still sees it.
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-me" });
    const admin = adminWithTwoHerzies();
    mockAdmin.mockReturnValue(admin as never);

    const res = await GET(getRequest("HERZ-FRIEND,HERZ-STRANGER"));
    const { herzies } = (await responseJson(res)) as { herzies: Profile[] };

    expect(herzies.find((h) => h.friendCode === "HERZ-STRANGER")?.band).toEqual(
      { name: "Night Owls", tag: "OWL", xp: 12000, role: "rookie" },
    );
    expect(
      herzies.find((h) => h.friendCode === "HERZ-FRIEND")?.band,
    ).toBeUndefined();

    const calls = admin.rpc.mock.calls.filter(([name]) => name === "bands_of");
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toEqual({
      p_users: ["user-friend", "user-stranger"],
    });
  });

  it.each([
    ["HERZ-FRIEND", "user-friend", true],
    ["HERZ-STRANGER", "user-stranger", false],
  ])("single lookup of %s asks for listening data only when allowed", async (code, userId, expectListening) => {
    // ?code= is a separate branch from ?codes= and ends in .single(), so it
    // needs its own mock shape — a bare row, not an array.
    mockAuth.mockResolvedValue({ accountId: "account-1", userId: "user-me" });
    const admin = singleHerzieAdmin(code, userId);
    mockAdmin.mockReturnValue(admin as never);

    const res = await GET(
      new Request(`http://localhost/api/lookup?code=${code}`, {
        headers: { Authorization: "Bearer valid-token" },
      }),
    );
    const { herzie } = (await responseJson(res)) as { herzie: Profile };

    const called = admin.rpc.mock.calls.map(([name]) => name);
    expect(called).toContain("herzie_ranks");
    expect(called.includes("top_artists_for_users")).toBe(expectListening);
    expect(herzie.lastPlayed !== null).toBe(expectListening);
    expect(herzie.globalRank).toBe(expectListening ? 2 : 7);
  });
});
