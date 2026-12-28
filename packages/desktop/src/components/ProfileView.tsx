import {
  BAND_ROLE_LABELS,
  type BandMembership,
  bandLevel,
  formatStat,
  getHerzieStats,
  type HerzieProfile,
  isBandOfficer,
  STAT_LABELS,
  shownStatKeys,
} from "@herzies/shared";
import { useEffect, useState } from "react";
import { useHomeStageOffset } from "../hooks/useStageAlignment";
import { bandCall } from "../lib/band";
import { useHerzieStage } from "../lib/overlayStage";
import { cn } from "../lib/utils";
import { herzies } from "../tauri-bridge";
import { BackButton } from "./BackButton";
import { HERZIE_STAGE_HEIGHT, HerzieWithSky } from "./HerzieWithSky";
import { List } from "./List";
import { ProfileBadges } from "./ProfileBadges";
import { TabButton } from "./TabButton";
import { TitleLabel } from "./TitleLabel";
import { TrackCard } from "./TrackCard";
import { View } from "./View";

/** Profile content tabs. "music" (now playing / last played) is the default. */
type ProfileTab = "music" | "artists" | "stats";

/** Whether a friend is playing something right now — from their track, or,
 * for a friend who keeps their listening private, from the bare flag the
 * server sends in its place. */
export function isListening(profile: HerzieProfile | undefined): boolean {
  return !!profile?.nowPlaying || !!profile?.isListening;
}

function formatTimeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function ProfileView({
  profile,
  onBack,
  onTrade,
  onAdd,
  onRemove,
  canRemove,
  isFriend,
  isSelf,
  requestPending,
  myBand,
  stageOverride,
  active = true,
}: {
  profile: HerzieProfile;
  /** Left out when there's nowhere to go back to (the window's close
   * button does the rest). */
  onBack?: () => void;
  onTrade: () => void;
  onAdd: () => void;
  onRemove: () => void;
  canRemove?: boolean;
  /**
   * Whether the viewer is friends with this herzie. Listening data (now
   * playing, last played, top artists) is only shown to friends.
   */
  isFriend?: boolean;
  /** This is the viewer's own profile — hide trade/friend actions. */
  isSelf?: boolean;
  /** A friend request to this herzie is already pending (sent or received). */
  requestPending?: boolean;
  /** The viewer's own band: its tag is drawn green on a band-mate, and
   * its Kingpin and Executives can invite from here. */
  myBand?: BandMembership | null;
  stageOverride?: number | null;
  /**
   * This profile is on the visible view. Views are only hidden with a CSS
   * class, so without this the creature keeps animating behind whichever tab
   * the user actually switched to.
   */
  active?: boolean;
}) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [tab, setTab] = useState<ProfileTab>("music");
  /** "Invite to band": not pressed, in flight, sent, or the refusal. */
  const [bandInvite, setBandInvite] = useState<
    "idle" | "busy" | "sent" | { refused: string }
  >("idle");
  const canInviteToBand =
    !isSelf && !profile.band && !!myBand?.founded && isBandOfficer(myBand.role);
  const inviteToBand = async () => {
    if (bandInvite === "busy") return;
    setBandInvite("busy");
    const reply = await bandCall(
      herzies.bandInvite({ friendCode: profile.friendCode }),
    );
    setBandInvite(reply.ok ? "sent" : { refused: reply.error });
  };

  // The same ProfileView instance is reused as the viewer walks from one
  // herzie to the next, so the tab has to fall back to the default with the
  // profile — otherwise the second herzie opens on whichever tab was left
  // selected on the first.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resets on profile change, not on tab state
  useEffect(() => {
    setTab("music");
    setBandInvite("idle");
  }, [profile.friendCode]);

  // Drop recently played artists that came through without a name — they'd
  // otherwise render as a blank, rankless row.
  const topArtists = (profile.topArtists ?? []).filter((a) => a.name?.trim());

  // The server's totals include dice upgrades; without them (an older server,
  // or a profile cached before the field existed) fall back to summing what is
  // equipped, which is right except for upgrade levels.
  const stats = profile.stats ?? getHerzieStats(profile.equipped);
  // Lined up with Home's herzie when shown in Home's place; inside an
  // overlay window (Social) Home's offset means nothing, so it's centred.
  const homeOffset = useHomeStageOffset();
  const homeStageOffset = useHerzieStage().inOverlay ? null : homeOffset;

  return (
    <View
      backButton={onBack && <BackButton colour="cyan" onClick={onBack} />}
      action={<ProfileBadges profile={profile} />}
      colour="cyan"
      className="relative"
      childrenClassName="flex min-h-0 flex-col"
    >
      {/* The herzie stands where it does on Home (see useStageAlignment): the
          stage is absolute at Home's offset, with the flex-1 spacer keeping
          the info below it. Until Home has been measured, centred in the
          free space. */}
      {profile.friendCode && (
        <div
          className={cn(
            homeStageOffset === null
              ? "flex min-h-0 flex-1 items-center justify-center *:shrink-0"
              : "absolute inset-x-0 flex items-center justify-center",
          )}
          style={
            homeStageOffset === null
              ? undefined
              : { top: homeStageOffset, height: HERZIE_STAGE_HEIGHT }
          }
        >
          <HerzieWithSky
            grounded={homeStageOffset !== null}
            userId={profile.friendCode}
            stage={stageOverride ?? profile.stage}
            isPlaying={isFriend ? isListening(profile) : false}
            equipped={profile.equipped ?? {}}
            paused={!active}
          />
        </div>
      )}

      {homeStageOffset !== null && <div className="min-h-0 flex-1" />}

      {/* The herzie canvas paints at its own z-index: 1 (see shared's
          HerzieWithSky) and the sky sits fixed behind everything, so the text UI
          needs its own stacking context above them — otherwise a tall
          creature overlaps and hides these rows. */}
      <div className="relative z-10 shrink-0">
        <div className="mb-2 flex flex-col">
          <div className="text-ui-lg font-bold text-text">
            {profile.name}
            <span className="ml-2 text-[10px] font-normal text-text-dim">
              Lv. {profile.level}
            </span>
          </div>
          {/* The title worn, under the name (as on the duel's cards). */}
          <TitleLabel id={profile.title} className="text-ui-sm font-bold" />
          {profile.band && (
            <div className="mt-0.5 text-ui-sm">
              <span
                className={cn(
                  "font-bold tracking-[0.08em]",
                  myBand?.founded && myBand.tag === profile.band.tag
                    ? "text-green"
                    : "text-text/80",
                )}
              >
                {profile.band.tag}
              </span>{" "}
              <span className="text-text-dim">
                {profile.band.name} · Lv. {bandLevel(profile.band.xp)} ·{" "}
                {BAND_ROLE_LABELS[profile.band.role]}
              </span>
            </div>
          )}
        </div>

        {!isSelf && (
          <div className="mb-2 shrink-0">
            <div className="flex flex-wrap gap-1.5">
              {/* Trading needs a friendship: the server refuses otherwise. */}
              {isFriend && (
                <button
                  type="button"
                  className="btn text-purple"
                  onClick={onTrade}
                >
                  Trade
                </button>
              )}
              {!canRemove && requestPending && (
                <button type="button" className="btn text-text-dim" disabled>
                  Request sent
                </button>
              )}
              {!canRemove && !requestPending && (
                <button
                  type="button"
                  className="btn text-green"
                  onClick={onAdd}
                >
                  Add friend
                </button>
              )}
              {canRemove && confirmRemove ? (
                <>
                  <button
                    type="button"
                    className="btn text-red"
                    onClick={onRemove}
                  >
                    Yes, remove
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setConfirmRemove(false)}
                  >
                    Cancel
                  </button>
                </>
              ) : canRemove ? (
                <button
                  type="button"
                  className="btn text-red"
                  onClick={() => setConfirmRemove(true)}
                >
                  Remove friend
                </button>
              ) : null}
              {canInviteToBand && (
                <button
                  type="button"
                  className="btn text-green"
                  disabled={bandInvite === "busy" || bandInvite === "sent"}
                  onClick={inviteToBand}
                >
                  {bandInvite === "busy"
                    ? "Inviting…"
                    : bandInvite === "sent"
                      ? "Invited"
                      : "Invite to band"}
                </button>
              )}
            </div>
            {typeof bandInvite === "object" && (
              <div className="mt-1 text-ui text-red">{bandInvite.refused}</div>
            )}
          </div>
        )}
        <div className="mb-2 flex gap-1 border-b border-white/15 text-ui">
          <TabButton
            colour="cyan"
            active={tab === "music"}
            onClick={() => setTab("music")}
          >
            {isFriend && isListening(profile) ? "Now playing" : "Last played"}
          </TabButton>
          <TabButton
            colour="cyan"
            active={tab === "artists"}
            onClick={() => setTab("artists")}
          >
            Top Artists
          </TabButton>
          <TabButton
            colour="cyan"
            active={tab === "stats"}
            onClick={() => setTab("stats")}
          >
            Stats
          </TabButton>
        </div>

        {/* Fixed panel height: the herzie above takes the leftover space, so
            a shorter tab's content would otherwise let this whole block sink
            and the tab row would jump as the viewer switches tabs. Three top
            artist rows tall: the stats scroll inside it, the artwork fills
            it. */}
        <div className="h-16">
          {/* Stats are game data, not listening data, so unlike the other two
              tabs they are not held back from non-friends. */}
          {tab === "stats" ? (
            // A short scrolling list: a well-geared herzie has a long one,
            // and it would push the herzie above off the window.
            <List className="h-full">
              {shownStatKeys(stats).map((key) => (
                <div
                  key={key}
                  className="flex justify-between border-b border-white/15 py-0.5 text-ui last:border-b-0"
                >
                  <span className="text-text-dim">{STAT_LABELS[key]}</span>
                  <span
                    className={stats[key] > 0 ? "text-cyan" : "text-text-dim"}
                  >
                    {formatStat(key, stats[key] ?? 0)}
                  </span>
                </div>
              ))}
            </List>
          ) : !isFriend ? (
            <div>
              <div className="text-ui-sm text-text-dim">
                Become friends to share music
              </div>
            </div>
          ) : profile.listeningHidden ? (
            <div className="text-ui-sm text-text-dim">
              {tab === "music" && isListening(profile)
                ? `${profile.name} is listening, but keeps what to themselves`
                : `${profile.name} keeps their listening private`}
            </div>
          ) : tab === "music" ? (
            profile.nowPlaying ? (
              <TrackCard
                artClassName="h-16 w-16"
                title={profile.nowPlaying.title}
                artist={profile.nowPlaying.artist}
                albumArtUrl={profile.nowPlaying.albumArtUrl}
              />
            ) : profile.lastPlayed ? (
              <TrackCard
                artClassName="h-16 w-16"
                title={profile.lastPlayed.title}
                artist={profile.lastPlayed.artist}
                albumArtUrl={profile.lastPlayed.albumArtUrl}
                meta={formatTimeAgo(profile.lastPlayed.listenedAt)}
              />
            ) : (
              <div className="text-ui-sm text-text-dim">Nothing played yet</div>
            )
          ) : topArtists.length > 0 ? (
            <div>
              {topArtists.map((a, i) => (
                <div
                  key={a.name}
                  className="flex justify-between border-b border-white/15 py-0.5 text-ui last:border-b-0"
                >
                  <span className="text-text">
                    {i + 1}. {a.name}
                  </span>
                  <span className="text-text-dim">{a.plays} plays</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-ui-sm text-text-dim">No top artists yet</div>
          )}
        </div>
      </div>
    </View>
  );
}
