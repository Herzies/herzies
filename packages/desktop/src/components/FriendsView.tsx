import type {
  BandInvite,
  BandSync,
  FriendRequestSummary,
  FriendSearchResult,
  Herzie,
  HerzieProfile,
} from "@herzies/shared";
import { useEffect, useRef, useState } from "react";
import { usePoll } from "../hooks/usePoll";
import { answerBandInvite } from "../lib/band";
import { notify } from "../lib/notices";
import { cn } from "../lib/utils";
import { herzies, type OngoingTrade, useWindowFocused } from "../tauri-bridge";
import { BandTag } from "./BandTag";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";
import { List } from "./List";
import { isListening, ProfileView } from "./ProfileView";
import { TabButton } from "./TabButton";
import { View } from "./View";

const FRIEND_POLL_MS = 15_000;
const TRADES_POLL_MS = 5_000;
const SEARCH_DEBOUNCE_MS = 350;

type Tab = "friends" | "requests" | "add" | "trades";

/** Right-click target in the friends list. Keyed by code, not profile — rows
 * render from the code alone while a profile is still loading. */
type FriendMenuTarget = {
  code: string;
  x: number;
  y: number;
  /** Second step of the remove flow, mirroring ProfileView's confirm. */
  confirmRemove: boolean;
};

export function FriendsView({
  herzie,
  friends,
  incomingRequests,
  band,
  outgoingRequests,
  onStartTrade,
  onResumeTrade,
  stageOverride,
  openProfileCode,
  onProfileOpened,
  onProfileBack,
  openedFromTown = false,
  tab,
  onTabChange,
  onActivity,
  active = true,
  rootKey = 0,
}: {
  herzie: Herzie;
  friends: Record<string, HerzieProfile>;
  incomingRequests: FriendRequestSummary[];
  outgoingRequests: FriendRequestSummary[];
  /** The viewer's band and the band invites waiting for it: the tag on a
   * band-mate's row is green, and the invites wait under Requests. */
  band?: BandSync | null;
  onStartTrade: (code: string) => void;
  onResumeTrade: (tradeId: string) => void;
  stageOverride?: number | null;
  openProfileCode?: string | null;
  onProfileOpened?: () => void;
  /** Back was pressed on a profile: lets whoever opened it take the player
   * back to where they came from (the Town, say). */
  onProfileBack?: () => void;
  /** `openProfileCode` came from a herzie clicked in the Town: that profile
   * gets no back button, and is gone the next time the window opens. */
  openedFromTown?: boolean;
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  onActivity?: (message: string) => void;
  /** False while another view is shown. This view stays mounted when hidden
   * (main.tsx toggles visibility with CSS), and `tab` is lifted into main.tsx
   * so it survives navigating away — without this gate the polls below kept
   * running from behind the Home screen, fetching data nobody could see. */
  active?: boolean;
  /** Bumped when the Social tab is re-selected while already on it: back
   * out of an open profile. */
  rootKey?: number;
}) {
  // The open profile. Shown from the latest lookup of its code (`friends`,
  // which every lookup updates), not from the copy it was opened with: that
  // copy can be days old (the friends cache on disk) and never changed, so
  // the herzie showed what it used to wear.
  const [opened, setSelectedFriend] = useState<HerzieProfile | null>(null);
  const selectedFriend = opened ? (friends[opened.friendCode] ?? opened) : null;
  const selectedCode = selectedFriend?.friendCode ?? null;
  // Fresh on every open, friend or not: the friends poll only covers
  // friends, and only every so often. Not when it was just looked up to
  // open it.
  const justFetched = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedCode) return;
    if (justFetched.current === selectedCode) {
      justFetched.current = null;
      return;
    }
    herzies.friendLookup([selectedCode]);
  }, [selectedCode]);
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<FriendSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [ongoingTrades, setOngoingTrades] = useState<OngoingTrade[] | null>(
    null,
  );
  const [friendMenu, setFriendMenu] = useState<FriendMenuTarget | null>(null);
  const bandInvites = band?.invites ?? [];
  /** The tag of the viewer's own band, once it's founded and worn. */
  const myTag = band?.membership?.founded ? band.membership.tag : null;
  const waiting = incomingRequests.length + bandInvites.length;
  /** The band invite being answered, and how. */
  const [answering, setAnswering] = useState<{
    id: string;
    accept: boolean;
  } | null>(null);
  /** As the prompt answers one (main.tsx): joining is said by the answer
   * itself, a refusal here as a notice. */
  const answerInvite = async (invite: BandInvite, accept: boolean) => {
    if (answering) return;
    setAnswering({ id: invite.id, accept });
    const refused = await answerBandInvite(invite, accept);
    setAnswering(null);
    if (refused) notify(refused);
  };
  // The Friends sub-tab last open, for coming back to it from Trades.
  const lastFriendsTab = useRef<Exclude<Tab, "trades">>("friends");
  if (tab !== "trades") lastFriendsTab.current = tab;

  // Compared against the last key rather than run on mount, so a profile
  // opened from chat on first render isn't closed straight away.
  const rootKeyRef = useRef(rootKey);
  useEffect(() => {
    if (rootKeyRef.current === rootKey) return;
    rootKeyRef.current = rootKey;
    setSelectedFriend(null);
    setFriendMenu(null);
  }, [rootKey]);
  const focused = useWindowFocused();

  const friendCodesKey = herzie.friendCodes.join(",");
  const friendsRef = useRef(friends);
  friendsRef.current = friends;

  /** Says what went wrong, for a moment (lib/notices.ts). What went right
   * the backend announces itself (an "activity", which main.tsx shows). */
  const flash = (result: { success: boolean; message: string }) => {
    if (!result.success) notify(result.message);
  };

  // Background refresh when codes change and any profile is missing from cache.
  useEffect(() => {
    if (!friendCodesKey) return;
    const codes = friendCodesKey.split(",");
    if (codes.every((code) => friendsRef.current[code])) return;
    herzies.friendLookup(codes);
  }, [friendCodesKey]);

  // Poll friend profiles while this view is actually on screen (now playing /
  // online status). /lookup is the app's most expensive endpoint — 2-3s for a
  // full friend list — so running it from behind another view was pure waste.
  usePoll(() => herzies.friendLookup(friendCodesKey.split(",")), {
    enabled: active && !!friendCodesKey,
    focused,
    everyMs: FRIEND_POLL_MS,
    key: friendCodesKey,
  });

  // Whether the open profile came from the Town (see openedFromTown).
  const [profileBackCloses, setProfileBackCloses] = useState(false);
  const openedFromTownRef = useRef(openedFromTown);
  openedFromTownRef.current = openedFromTown;
  useEffect(() => {
    if (selectedFriend === null) setProfileBackCloses(false);
  }, [selectedFriend]);
  // Closed: a profile from the Town doesn't wait for the next visit.
  useEffect(() => {
    if (!active && profileBackCloses) setSelectedFriend(null);
  }, [active, profileBackCloses]);

  // Open profile from chat (or other external navigation).
  useEffect(() => {
    if (!openProfileCode) return;
    setProfileBackCloses(openedFromTownRef.current);
    const cached = friendsRef.current[openProfileCode];
    if (cached) {
      setSelectedFriend(cached);
      onProfileOpened?.();
      return;
    }
    herzies.friendLookup([openProfileCode]).then((result) => {
      const profile = result[openProfileCode];
      if (profile) {
        justFetched.current = openProfileCode;
        setSelectedFriend(profile);
      }
      onProfileOpened?.();
    });
  }, [openProfileCode, onProfileOpened]);

  // Debounced search (code or name).
  useEffect(() => {
    const q = search.trim();
    if (!q) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const handle = setTimeout(async () => {
      const results = await herzies.friendSearch(q).catch(() => []);
      setSearchResults(results);
      setSearching(false);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [search]);

  // Fetch ongoing trades when the tab is opened and refresh while focused.
  usePoll(
    (alive) =>
      herzies
        .fetchOngoingTrades()
        .then((res) => {
          if (alive()) setOngoingTrades(res.trades);
        })
        .catch(() => {}),
    { enabled: active && tab === "trades", focused, everyMs: TRADES_POLL_MS },
  );

  const outgoingCodes = new Set(outgoingRequests.map((r) => r.friendCode));

  // Nothing here waits on the answer: the backend lists the request as sent
  // (`outgoingRequests`) before it asks the server, and takes it back if
  // the server refuses, so the buttons for it follow at once.
  const handleSendRequest = async (code: string, name?: string) => {
    const normalized = code.trim().toUpperCase();
    if (!normalized) return;
    const result = await herzies.friendAdd(normalized, name);
    flash(result);
    // Success is logged by the backend, with their name.
    if (!result.success) onActivity?.(result.message);
  };

  const handleAccept = async (requestId: string) => {
    const result = await herzies.friendRequestAccept(requestId);
    flash(result);
  };

  const handleDecline = async (requestId: string) => {
    const result = await herzies.friendRequestDecline(requestId);
    flash(result);
  };

  const handleCancel = async (requestId: string) => {
    const result = await herzies.friendRequestCancel(requestId);
    flash(result);
  };

  const handleRemove = async (code: string) => {
    const result = await herzies.friendRemove(code);
    flash(result);
  };

  /** Trade / remove for a right-clicked friend row. Remove is two-step, like
   * the button on their profile — the menu swaps to a confirm pair in place. */
  const friendMenuItems = (target: FriendMenuTarget): ContextMenuItem[] => {
    if (target.confirmRemove) {
      return [
        {
          label: "Yes, remove",
          onClick: () => {
            setFriendMenu(null);
            void handleRemove(target.code);
          },
        },
        { label: "Cancel", onClick: () => setFriendMenu(null) },
      ];
    }
    return [
      {
        label: "Trade",
        onClick: () => {
          setFriendMenu(null);
          onStartTrade(target.code);
        },
      },
      {
        label: "Remove friend",
        onClick: () => setFriendMenu({ ...target, confirmRemove: true }),
      },
    ];
  };

  const copyFriendCode = async () => {
    await navigator.clipboard.writeText(herzie.friendCode);
    notify(`Copied ${herzie.friendCode}!`, { kind: "success" });
  };

  if (selectedFriend) {
    const code = selectedFriend.friendCode;
    return (
      <ProfileView
        profile={selectedFriend}
        onBack={
          // Opened from the Town: back would only close the window, which
          // its close button already does.
          profileBackCloses
            ? undefined
            : () => {
                setSelectedFriend(null);
                onProfileBack?.();
              }
        }
        onTrade={() => {
          setSelectedFriend(null);
          onStartTrade(code);
        }}
        onAdd={async () => {
          await handleSendRequest(code, selectedFriend.name);
        }}
        onRemove={async () => {
          await handleRemove(code);
          setSelectedFriend(null);
        }}
        canRemove={herzie.friendCodes.includes(code)}
        isFriend={herzie.friendCodes.includes(code)}
        requestPending={outgoingCodes.has(code)}
        myBand={band?.membership}
        stageOverride={stageOverride}
        active={active}
      />
    );
  }

  const showLoading =
    herzie.friendCodes.length > 0 &&
    herzie.friendCodes.some((code) => !friends[code]);

  const sortedCodes = [...herzie.friendCodes].sort(
    (a, b) => Number(isListening(friends[b])) - Number(isListening(friends[a])),
  );

  return (
    <View colour="cyan" childrenClassName="flex min-h-0 flex-col">
      <div className="mb-2 flex gap-1 border-b border-white/15 text-ui">
        <TabButton
          active={tab !== "trades"}
          onClick={() => onTabChange(lastFriendsTab.current)}
        >
          Friends
          {waiting > 0 && <span className="ml-1 text-green">({waiting})</span>}
        </TabButton>
        <TabButton
          active={tab === "trades"}
          onClick={() => onTabChange("trades")}
        >
          Trades
          {ongoingTrades && ongoingTrades.length > 0 && (
            <span className="ml-1 text-purple">({ongoingTrades.length})</span>
          )}
        </TabButton>
      </div>
      {tab !== "trades" && (
        <div className="mb-1.5 flex gap-1">
          <TabButton
            active={tab === "friends"}
            onClick={() => onTabChange("friends")}
          >
            All friends
          </TabButton>
          <TabButton
            active={tab === "requests"}
            onClick={() => onTabChange("requests")}
          >
            Requests
            {waiting > 0 && (
              <span className="ml-1 text-green">({waiting})</span>
            )}
          </TabButton>
          <TabButton active={tab === "add"} onClick={() => onTabChange("add")}>
            Add friend
          </TabButton>
        </div>
      )}

      {tab === "friends" && (
        <>
          <div className="mb-2 text-[10px] text-text-dim">
            Your code:{" "}
            <button
              type="button"
              className="cursor-pointer border-none bg-transparent p-0 font-bold text-cyan hover:text-cyan/80"
              title="Copy friend code"
              onClick={copyFriendCode}
            >
              {herzie.friendCode}
            </button>
          </div>

          <List className="min-h-0 flex-1">
            {herzie.friendCodes.length === 0 ? (
              <div className="pt-5 text-center text-ui text-text-dim">
                No friends yet. Add some from the Add friend tab!
              </div>
            ) : (
              sortedCodes.map((code) => {
                const profile = friends[code];
                const online = isListening(profile);
                return (
                  <div
                    key={code}
                    className="flex items-center justify-between border-b border-white/15 last:border-b-0"
                  >
                    <button
                      type="button"
                      className={cn(
                        "text-left py-1.5 w-full group",
                        profile ? "cursor-pointer" : "",
                      )}
                      onClick={() => profile && setSelectedFriend(profile)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setFriendMenu({
                          code,
                          x: e.clientX,
                          y: e.clientY,
                          confirmRemove: false,
                        });
                      }}
                    >
                      <div className="flex items-center gap-1 text-ui text-text group-hover:text-cyan">
                        {online && (
                          <span className="text-cyan" title="Listening now">
                            ●
                          </span>
                        )}
                        {profile?.band && (
                          <BandTag
                            tag={profile.band.tag}
                            own={profile.band.tag === myTag}
                          />
                        )}
                        {profile?.name ?? code}
                        {profile?.globalRank && (
                          <span
                            className="text-[10px] text-text-dim"
                            title={
                              profile.globalTotal
                                ? `Ranked #${profile.globalRank} of ${profile.globalTotal}`
                                : undefined
                            }
                          >
                            #{profile.globalRank}
                          </span>
                        )}
                      </div>
                      <div
                        className={cn(
                          "text-[10px] line-clamp-1",
                          online ? "text-cyan" : "text-text-dim",
                        )}
                      >
                        {profile ? (
                          online && profile.nowPlaying ? (
                            <>
                              ♪ {profile.nowPlaying.title}
                              <span className="text-text-dim">
                                {" "}
                                — {profile.nowPlaying.artist}
                              </span>
                            </>
                          ) : (
                            `Lv.${profile.level} · Stage ${profile.stage}`
                          )
                        ) : showLoading ? (
                          "Loading..."
                        ) : (
                          code
                        )}
                      </div>
                    </button>
                  </div>
                );
              })
            )}
          </List>
        </>
      )}

      {tab === "requests" && (
        <List className="min-h-0 flex-1">
          {bandInvites.length > 0 && (
            <div className="mb-3">
              <div className="mb-1 text-[10px] text-text-dim">Band invites</div>
              {bandInvites.map((invite) => {
                const mine = answering?.id === invite.id;
                return (
                  <div
                    key={invite.id}
                    className="flex items-center justify-between gap-2 border-b border-white/15 py-1.5 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-1.5 text-ui text-text">
                        <BandTag tag={invite.tag} own={false} />
                        <span className="truncate">{invite.name}</span>
                      </div>
                      <div className="text-[10px] text-text-dim">
                        from {invite.from}
                        {!invite.founded && " · a charter to sign"}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        className="btn text-green"
                        disabled={answering !== null}
                        onClick={() => answerInvite(invite, true)}
                      >
                        {invite.founded
                          ? mine && answering.accept
                            ? "Joining…"
                            : "Join"
                          : mine && answering.accept
                            ? "Signing…"
                            : "Sign"}
                      </button>
                      <button
                        type="button"
                        className="btn text-text-dim"
                        disabled={answering !== null}
                        onClick={() => answerInvite(invite, false)}
                      >
                        {mine && !answering.accept ? "Declining…" : "Decline"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {bandInvites.length > 0 && incomingRequests.length > 0 && (
            <div className="mb-1 text-[10px] text-text-dim">
              Friend requests
            </div>
          )}
          {incomingRequests.length === 0
            ? bandInvites.length === 0 && (
                <div className="pt-5 text-center text-ui text-text-dim">
                  No friend requests right now.
                </div>
              )
            : incomingRequests.map((req) => (
                <div
                  key={req.requestId}
                  className="flex items-center justify-between gap-2 border-b border-white/15 py-1.5 last:border-b-0"
                >
                  <div className="min-w-0">
                    <div className="truncate text-ui text-text">{req.name}</div>
                    <div className="text-[10px] text-text-dim">
                      {req.friendCode}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      className="btn text-green"
                      onClick={() => handleAccept(req.requestId)}
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      className="btn text-text-dim"
                      onClick={() => handleDecline(req.requestId)}
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
        </List>
      )}

      {tab === "add" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <input
            className="input mb-2"
            placeholder="Search by name or HERZ-XXXX"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <List className="min-h-0 flex-1">
            {search.trim() ? (
              <SearchResults
                results={searchResults}
                searching={searching}
                friendCodes={herzie.friendCodes}
                sentCodes={outgoingCodes}
                onSend={handleSendRequest}
              />
            ) : null}

            {outgoingRequests.length > 0 && !search.trim() && (
              <div>
                <div className="mb-1 text-[10px] text-text-dim">Sent</div>
                {outgoingRequests.map((req) => (
                  <div
                    key={req.friendCode}
                    className="flex items-center justify-between gap-2 border-b border-white/15 py-1.5 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-ui text-text">
                        {req.name}
                      </div>
                      <div className="text-[10px] text-text-dim">
                        {req.friendCode}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn shrink-0 text-text-dim"
                      // Just sent: listed before the server has answered,
                      // its id comes with the next sync.
                      disabled={!req.requestId}
                      onClick={() => handleCancel(req.requestId)}
                    >
                      Cancel
                    </button>
                  </div>
                ))}
              </div>
            )}

            {!search.trim() && outgoingRequests.length === 0 && (
              <div className="pt-5 text-center text-ui text-text-dim">
                Search for a herzie by name or friend code.
              </div>
            )}
          </List>
        </div>
      )}

      {tab === "trades" && (
        <List className="min-h-0 flex-1">
          {ongoingTrades === null ? (
            <div className="pt-5 text-center text-ui text-text-dim">
              Loading…
            </div>
          ) : ongoingTrades.length === 0 ? (
            <div className="pt-5 text-center text-ui text-text-dim">
              No ongoing trades. <br />
              Start one from a friend's profile!
            </div>
          ) : (
            ongoingTrades.map((trade) => (
              <div
                key={trade.tradeId}
                className="flex items-center justify-between gap-2 border-b border-white/15 py-1.5 last:border-b-0"
              >
                <div className="min-w-0">
                  <div className="truncate text-ui text-text">
                    {trade.partnerName}
                  </div>
                  <div className="text-[10px] text-text-dim">
                    {tradeStateLabel(trade)}
                    {" · "}
                    {formatExpiry(trade.expiresAt)}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn shrink-0 text-purple"
                  onClick={() => onResumeTrade(trade.tradeId)}
                >
                  {trade.state === "pending" && trade.role === "target"
                    ? "Join"
                    : "Rejoin"}
                </button>
              </div>
            ))
          )}
        </List>
      )}

      {friendMenu && (
        <ContextMenu
          x={friendMenu.x}
          y={friendMenu.y}
          items={friendMenuItems(friendMenu)}
          onClose={() => setFriendMenu(null)}
        />
      )}
    </View>
  );
}

function tradeStateLabel(trade: OngoingTrade): string {
  if (trade.state === "pending") {
    return trade.role === "initiator"
      ? "Waiting for them to join"
      : "They're waiting for you";
  }
  if (trade.state === "both_locked") return "Ready to confirm";
  return "In progress";
}

function formatExpiry(expiresAt: string): string {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return "expiring…";
  const mins = Math.ceil(ms / 60_000);
  return `expires in ${mins}m`;
}

function SearchResults({
  results,
  searching,
  friendCodes,
  sentCodes,
  onSend,
}: {
  results: FriendSearchResult[];
  searching: boolean;
  /** Who's a friend and who's been sent a request, now: a result's own
   * `relationship` is from when the search ran, before any click here. */
  friendCodes: string[];
  sentCodes: Set<string>;
  onSend: (code: string, name: string) => void;
}) {
  if (searching && results.length === 0) {
    return (
      <div className="pt-5 text-center text-ui text-text-dim">Searching…</div>
    );
  }
  if (results.length === 0) {
    return (
      <div className="pt-5 text-center text-ui text-text-dim">No matches.</div>
    );
  }
  return (
    <>
      {results.map((r) => {
        const relationship = friendCodes.includes(r.friendCode)
          ? "friends"
          : sentCodes.has(r.friendCode)
            ? "pending_sent"
            : r.relationship;
        return (
          <div
            key={r.friendCode}
            className="flex items-center justify-between gap-2 border-b border-white/15 py-1.5 last:border-b-0"
          >
            <div className="min-w-0">
              <div className="truncate text-ui text-text">{r.name}</div>
              <div className="text-[10px] text-text-dim">
                {r.friendCode} · Lv.{r.level}
              </div>
            </div>
            {relationship === "friends" ? (
              <span className="shrink-0 text-[10px] text-text-dim">
                Friends
              </span>
            ) : relationship === "pending_sent" ? (
              <span className="shrink-0 text-[10px] text-text-dim">
                Requested
              </span>
            ) : relationship === "pending_received" ? (
              <button
                type="button"
                className="btn shrink-0 text-green"
                onClick={() => onSend(r.friendCode, r.name)}
                title="They already requested you"
              >
                Accept
              </button>
            ) : (
              <button
                type="button"
                className="btn shrink-0 text-green"
                onClick={() => onSend(r.friendCode, r.name)}
              >
                Add
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}
