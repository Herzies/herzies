import {
  type BandInvitePref,
  CLASS_DEFS,
  CLASS_IDS,
  type HerzieClass,
  type HerzieList,
  type HerzieSummary,
  RESTORE_DAYS,
} from "@herzies/shared";
import type { Update } from "@tauri-apps/plugin-updater";
import { useEffect, useState } from "react";
import { bandCall } from "../lib/band";
import { notify } from "../lib/notices";
import { IS_MAC } from "../lib/platform";
import { restartTutorial } from "../lib/tutorial";
import { cn } from "../lib/utils";
import type { AppState, ListeningSources } from "../tauri-bridge";
import { herzies, useGhostMode } from "../tauri-bridge";

import { Checkbox } from "./Checkbox";
import { HotbarKeySettings } from "./HotbarKeySettings";
import { TabButton } from "./TabButton";
import { TypeToConfirmOverlay } from "./TypeToConfirmOverlay";
import { debugDropLoot } from "./town/combat/fight";
import { debugBossResults } from "./town/combat/results";
import {
  aimSensitivity,
  SENSITIVITY_MAX,
  SENSITIVITY_MIN,
  setAimSensitivity,
} from "./town/combat/sensitivity";
import {
  type DuelRequests,
  duelRequests as readDuelRequests,
  setDuelRequests,
} from "./town/duel/store";
import { setBpmShown, setFpsShown, useBpmShown, useFpsShown } from "./town/fps";
import {
  defaultPixelSize,
  PIXEL_SIZE_MAX,
  PIXEL_SIZE_MIN,
  setTownPixelSize,
  setTownSupersample,
  useTownPixelSize,
  useTownSupersample,
} from "./town/pixelSize";
import { goToMap, useTownMap } from "./town/runtime";
import { setSfxMuted, sfxMuted } from "./town/sfx";
import { MOVE_TO_APPLICATIONS_HINT } from "./UpdateAvailableOverlay";
import { View } from "./View";

/** Debug > Teleport: straight to a map's spawn, no portal needed. */
const TELEPORTS = [["home", "Home"]] as const;

/** Privacy > Duel requests: who may challenge you. */
const DUEL_REQUESTS: readonly (readonly [DuelRequests, string])[] = [
  ["everyone", "Everyone"],
  ["friends", "Friends only"],
  ["nobody", "Nobody"],
];

/** Privacy > Band invites: who may invite you to a band. */
const BAND_INVITES: readonly (readonly [BandInvitePref, string])[] = [
  ["everyone", "Everyone"],
  ["friends", "Friends only"],
  ["nobody", "Nobody"],
];

/** Debug is for dev builds only. */
const TABS = [
  "Account",
  "Privacy",
  "Controls",
  "Graphics",
  "Audio",
  "Debug",
] as const;
type SettingsTab = (typeof TABS)[number];
const tabs: readonly SettingsTab[] = import.meta.env.DEV
  ? TABS
  : TABS.filter((t) => t !== "Debug");

/**
 * Account > the account's other herzies, to delete one and keep the rest.
 * Not the selected one (the one being played): select another first. Each
 * can be restored from the Herzies window for a while (RESTORE_DAYS).
 * Nothing's shown with no other herzie to delete.
 */
function DeleteHerzies({ selectedId }: { selectedId: string }) {
  const [list, setList] = useState<HerzieList | null>(null);
  const [deleting, setDeleting] = useState<HerzieSummary | null>(null);
  // Fetched again for a newly selected herzie: who's "other" has changed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refetched for a newly selected herzie, whose id isn't read here
  useEffect(() => {
    let live = true;
    herzies.listHerzies().then(
      (next) => {
        if (live) setList(next);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [selectedId]);
  const others = list?.herzies.filter((h) => h.id !== selectedId) ?? [];
  if (others.length === 0) return null;
  return (
    <div className="mt-5 border-t border-white/10 pt-3">
      <div className="mb-1.5 text-ui-sm text-text-dim">
        Delete one of your other herzies and keep the rest. To delete the
        selected one, select another first.
      </div>
      <div className="flex flex-col gap-1.5">
        {others.map((h) => (
          <div key={h.id} className="flex items-center gap-3 text-ui">
            <div className="min-w-0 flex-1 truncate">
              {h.name}
              <span className="text-text-dim"> · Level {h.level}</span>
            </div>
            <button
              type="button"
              className="btn border-[#555] text-text-dim hover:text-red"
              onClick={() => setDeleting(h)}
            >
              Delete
            </button>
          </div>
        ))}
      </div>
      {deleting && (
        <TypeToConfirmOverlay
          title={`Delete ${deleting.name}?`}
          titleId="delete-herzie-title"
          expected={deleting.name}
          ask="Type its name to delete it:"
          confirmLabel="Delete"
          busyLabel="Deleting..."
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            setList(await herzies.deleteHerzie(deleting.id, deleting.name));
            setDeleting(null);
          }}
        >
          <div>
            You can restore it from the Herzies window for {RESTORE_DAYS} days.
            After that it's gone for good, with its items, friends and progress.
          </div>
          <div>
            What you bought for it in the store moves to your selected herzie
            then.
          </div>
        </TypeToConfirmOverlay>
      )}
    </div>
  );
}

type UpdateInstallStatus =
  | { kind: "idle" }
  | { kind: "installing"; downloaded: number; total: number | undefined }
  | { kind: "error"; message: string };

export function SettingsView({
  state,
  stageOverride,
  onStageOverride,
  classOverride,
  onClassOverride,
  onTestClassChoice,
  onPreviewOnboarding,
  onPreviewLoading,
  onTestUpdateAlert,
  onTestWhatsNew,
  availableUpdate,
  installStatus,
  updateBlocked,
  onInstallUpdate,
  hasActiveEventOverride,
  debugBossOverride,
  onToggleDebugBoss,
  debugMerchantOverride,
  onToggleDebugMerchant,
  debugTreatTraderOverride,
  onToggleDebugTreatTrader,
  onToggleActiveEventOverride,
  onSpawnDebugDrop,
}: {
  state: AppState;
  stageOverride: number | null;
  onStageOverride: (v: number | null) => void;
  /** Dev-only: draws the herzie holding a class's gear, to eyeball it. */
  classOverride: HerzieClass | null;
  onClassOverride: (v: HerzieClass | null) => void;
  /** Dev-only: opens the class choice; choosing in it is real. */
  onTestClassChoice: () => void;
  onPreviewOnboarding: () => void;
  onPreviewLoading: () => void;
  onTestUpdateAlert: () => void;
  onTestWhatsNew: () => void;
  availableUpdate: Update | null;
  installStatus: UpdateInstallStatus;
  /** See isUpdateInstallBlocked: the app must be moved before it can update. */
  updateBlocked: boolean;
  onInstallUpdate: () => void;
  hasActiveEventOverride: boolean;
  debugBossOverride: boolean;
  onToggleDebugBoss: () => void;
  debugMerchantOverride: boolean;
  onToggleDebugMerchant: () => void;
  debugTreatTraderOverride: boolean;
  onToggleDebugTreatTrader: () => void;
  onToggleActiveEventOverride: () => void;
  /** `diceOnly` narrows the spawned drop to a dice-type item — see the
   * "Spawn Dice Drop" button below. */
  onSpawnDebugDrop: (diceOnly?: boolean) => void;
}) {
  const [loggingIn, setLoggingIn] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  // Whose account it is: asked as someone logs in, forgotten as they log out.
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    if (!state.isOnline) {
      setEmail(null);
      return;
    }
    herzies
      .getAccountEmail()
      .then(setEmail)
      .catch(() => {});
  }, [state.isOnline]);
  const [mediaRemoteDebug, setMediaRemoteDebug] = useState<string | null>(null);
  const townMap = useTownMap();
  const [savingPrivacy, setSavingPrivacy] = useState(false);
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [aim, setAim] = useState(aimSensitivity);
  const [townSounds, setTownSounds] = useState(() => !sfxMuted());
  const fpsShown = useFpsShown();
  const bpmShown = useBpmShown();
  const [duelRequests, setDuelRequestsShown] = useState(readDuelRequests);
  // Band invites: the server holds it (invites arrive while you're away),
  // so the choice shows at once and goes back if the server refuses it.
  const [bandInvitesChosen, setBandInvitesChosen] =
    useState<BandInvitePref | null>(null);
  const bandInvitesSaved = state.band?.invitePref ?? "everyone";
  const bandInvites = bandInvitesChosen ?? bandInvitesSaved;
  // biome-ignore lint/correctness/useExhaustiveDependencies: what the server says now wins over an older choice
  useEffect(() => {
    setBandInvitesChosen(null);
  }, [bandInvitesSaved]);
  const chooseBandInvites = async (pref: BandInvitePref) => {
    if (pref === bandInvites) return;
    setBandInvitesChosen(pref);
    const reply = await bandCall(herzies.bandSetInvitePref(pref));
    if (reply.ok) return;
    setBandInvitesChosen(null);
    notify(reply.error);
  };
  const pixelSize = useTownPixelSize();
  const supersample = useTownSupersample();
  const [tab, setTab] = useState<SettingsTab>("Account");
  const shareListening = state.herzie?.shareListening ?? true;
  const ghostMode = useGhostMode();
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  useEffect(() => {
    herzies
      .getAlwaysOnTop()
      .then(setAlwaysOnTop)
      .catch(() => {});
  }, []);
  const [sources, setSources] = useState<ListeningSources>({
    musicApps: true,
    otherApps: true,
  });
  useEffect(() => {
    herzies
      .getListeningSources()
      .then(setSources)
      .catch(() => {});
  }, []);
  const setSource = (key: keyof ListeningSources, on: boolean) => {
    const next = { ...sources, [key]: on };
    setSources(next);
    herzies.setListeningSources(next).catch(() => setSources(sources));
  };

  const shortcuts: { key: string; label: string }[] = [
    { key: "H", label: "Home" },
    { key: "T", label: "World" },
    { key: "M", label: "Menu" },
    { key: "O", label: "Profile" },
    { key: "I", label: "Deck" },
    { key: "B", label: "Bag" },
    { key: "J", label: "Stats" },
    { key: "K", label: "Skills" },
    { key: "F", label: "Social" },
    { key: "G", label: "Band" },
    { key: "U", label: "Quests" },
    { key: "L", label: "Leaderboard" },
    { key: "P", label: "Premium shop" },
    { key: "⌘,", label: "Settings" },
    { key: "C", label: "Open chat" },
    { key: "Z", label: "Bigger Town window" },
    { key: "Esc", label: "Close chat, window or dialog" },
  ];

  return (
    <View
      colour="cyan"
      childrenClassName="flex min-h-0 flex-col overflow-y-auto"
    >
      <div className="mb-3 flex shrink-0 gap-1 border-b border-white/15 text-ui">
        {tabs.map((t) => (
          <TabButton key={t} active={tab === t} onClick={() => setTab(t)}>
            {t}
          </TabButton>
        ))}
      </div>

      {tab === "Account" && (
        <div className="mb-4">
          <div className="mb-1.5 text-ui text-text-dim">Account</div>
          {state.isOnline ? (
            <>
              {email && (
                <div className="mb-2 text-ui">
                  <span className="text-text-dim">Logged in as </span>
                  <span className="break-all">{email}</span>
                </div>
              )}
              <button
                type="button"
                className="btn text-red"
                onClick={() => herzies.logout()}
              >
                Logout
              </button>
              {state.herzie && <DeleteHerzies selectedId={state.herzie.id} />}
              <div className="mt-5 border-t border-white/10 pt-3">
                <div className="mb-1.5 text-ui-sm text-text-dim">
                  Delete your account and every herzie on it, for good.
                </div>
                <button
                  type="button"
                  className="btn border-[#555] text-text-dim hover:text-red"
                  onClick={() => setDeletingAccount(true)}
                >
                  Delete account
                </button>
              </div>
              {deletingAccount && (
                <TypeToConfirmOverlay
                  title="Delete your account?"
                  titleId="delete-account-title"
                  expected="DELETE"
                  ask="Type DELETE to confirm:"
                  confirmLabel="Delete account"
                  busyLabel="Deleting..."
                  onCancel={() => setDeletingAccount(false)}
                  onConfirm={async () => {
                    await herzies.deleteAccount();
                    setDeletingAccount(false);
                  }}
                >
                  <div>
                    All your herzies are deleted at once, with everything they
                    have, and so is your login{email && ` (${email})`}.
                  </div>
                  <div>
                    This can't be undone: nothing is kept to restore, and what
                    you bought in the store is lost.
                  </div>
                </TypeToConfirmOverlay>
              )}
            </>
          ) : (
            <button
              type="button"
              className="btn text-green"
              disabled={loggingIn}
              onClick={async () => {
                setLoggingIn(true);
                try {
                  await herzies.login();
                } catch {
                  // Failures are surfaced on the splash screen.
                } finally {
                  setLoggingIn(false);
                }
              }}
            >
              {loggingIn ? "Logging in..." : "Login"}
            </button>
          )}
        </div>
      )}

      {tab === "Privacy" && (
        <div className="mb-4 flex flex-col gap-3">
          <Checkbox
            checked={ghostMode}
            accent="var(--color-purple)"
            onChange={(on) => {
              herzies.setGhostMode(on).catch(() => {});
            }}
            className="items-start"
          >
            <span className="min-w-0">
              <span className="block text-ui">Ghost mode</span>
              <span className="block text-ui-sm text-text-dim">
                Pause tracking what you listen to: no XP, minutes or now playing
                until you turn it off.
              </span>
            </span>
          </Checkbox>
          <div>
            <div className="mb-1.5 text-ui">Count listening from</div>
            <div className="flex flex-col gap-2">
              <Checkbox
                checked={sources.musicApps}
                onChange={(on) => setSource("musicApps", on)}
                className="items-start"
              >
                <span className="min-w-0">
                  <span className="block text-ui">Music apps</span>
                  <span className="block text-ui-sm text-text-dim">
                    {IS_MAC
                      ? "Apple Music, Spotify, Tidal and Qobuz."
                      : "Spotify, Qobuz and Media Player."}
                  </span>
                </span>
              </Checkbox>
              <Checkbox
                checked={sources.otherApps}
                onChange={(on) => setSource("otherApps", on)}
                className="items-start"
              >
                <span className="min-w-0">
                  <span className="block text-ui">
                    Browsers &amp; other apps
                  </span>
                  <span className="block text-ui-sm text-text-dim">
                    YouTube, SoundCloud and any other player. A song counts once
                    MusicBrainz knows it.
                  </span>
                </span>
              </Checkbox>
            </div>
          </div>
          {state.herzie && (
            <div>
              <Checkbox
                checked={shareListening}
                disabled={!state.isOnline || savingPrivacy}
                onChange={async (share) => {
                  setSavingPrivacy(true);
                  setPrivacyError(null);
                  try {
                    await herzies.setShareListening(share);
                  } catch (e) {
                    setPrivacyError(String(e));
                  } finally {
                    setSavingPrivacy(false);
                  }
                }}
                className="items-start"
              >
                <span className="min-w-0">
                  <span className="block text-ui">
                    Share what you're listening to
                  </span>
                  <span className="block text-ui-sm text-text-dim">
                    Turn off to hide what you're listening to right now, and
                    your listening history for others. You'll still earn XP,
                    drops, and will be able to participate in events.
                  </span>
                </span>
              </Checkbox>
              {privacyError && (
                <div className="mt-1 text-[10px] text-red">
                  Couldn't save: {privacyError}
                </div>
              )}
            </div>
          )}
          <div>
            <div className="mb-1.5 text-ui">Duel requests</div>
            <div className="flex gap-1.5">
              {DUEL_REQUESTS.map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  className={cn(
                    "btn",
                    duelRequests === v
                      ? "border-cyan text-cyan"
                      : "border-[#555] text-text-dim",
                  )}
                  aria-pressed={duelRequests === v}
                  onClick={() => {
                    setDuelRequests(v);
                    setDuelRequestsShown(v);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-1 text-ui-sm text-text-dim">
              Who can challenge you to a duel in the Town. Challenges from
              anyone else are turned down for you, quietly.
            </div>
          </div>
          {/* Hidden on a server from before bands. */}
          {state.band && (
            <div>
              <div className="mb-1.5 text-ui">Band invites</div>
              <div className="flex gap-1.5">
                {BAND_INVITES.map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    className={cn(
                      "btn",
                      bandInvites === v
                        ? "border-cyan text-cyan"
                        : "border-[#555] text-text-dim",
                    )}
                    aria-pressed={bandInvites === v}
                    disabled={!state.isOnline}
                    onClick={() => chooseBandInvites(v)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="mt-1 text-ui-sm text-text-dim">
                Who can invite you to a band or ask you to sign a charter.
                Anyone else is told you aren't accepting invites.
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "Controls" && (
        <>
          <div className="mb-4">
            <div className="mb-1.5 text-ui text-text-dim">Window</div>
            <Checkbox
              checked={alwaysOnTop}
              onChange={(on) => {
                setAlwaysOnTop(on);
                herzies.setAlwaysOnTop(on).catch(() => setAlwaysOnTop(!on));
              }}
              className="items-start"
            >
              <span className="min-w-0">
                <span className="block text-ui">Always on top</span>
                <span className="block text-ui-sm text-text-dim">
                  Keep Herzies above your other windows.
                </span>
              </span>
            </Checkbox>
          </div>
          <div className="mb-4">
            <div className="mb-1.5 text-ui text-text-dim">Aiming</div>
            <label className="flex items-center gap-2 text-ui">
              <span className="shrink-0">Mouse sensitivity</span>
              <input
                type="range"
                min={SENSITIVITY_MIN}
                max={SENSITIVITY_MAX}
                step={0.05}
                value={aim}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setAim(v);
                  setAimSensitivity(v);
                }}
                className="min-w-0 flex-1"
              />
              <span className="w-10 shrink-0 text-right tabular-nums text-text-dim">
                {aim.toFixed(2)}×
              </span>
            </label>
          </div>
          <div className="mb-4">
            <HotbarKeySettings />
          </div>
          <div className="mb-4">
            <div className="mb-1.5 text-ui text-text-dim">
              Keyboard shortcuts
            </div>
            <div className="flex flex-col gap-0.5">
              {shortcuts.map((s) => (
                <div key={s.key} className="flex items-center gap-2 text-ui-sm">
                  <kbd className="inline-flex min-w-[18px] justify-center rounded border border-white/15 bg-bg-panel px-1 py-px text-ui-sm text-text">
                    {s.key}
                  </kbd>
                  <span className="text-text-dim">{s.label}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {tab === "Graphics" && (
        <div className="mb-4 flex flex-col gap-3">
          <Checkbox
            checked={supersample}
            onChange={setTownSupersample}
            className="items-start"
          >
            <span className="min-w-0">
              <span className="block text-ui">Supersampling</span>
              <span className="block text-ui-sm text-text-dim">
                Smooths the Town's pixels so distant things don't flicker as the
                camera moves. Takes more from your graphics card: turn it off if
                the Town stutters.
              </span>
            </span>
          </Checkbox>
          <Checkbox
            checked={fpsShown}
            onChange={setFpsShown}
            className="items-start"
          >
            <span className="min-w-0">
              <span className="block text-ui">Show FPS</span>
              <span className="block text-ui-sm text-text-dim">
                Frames per second, top right in Town.
              </span>
            </span>
          </Checkbox>
          <Checkbox
            checked={bpmShown}
            onChange={setBpmShown}
            className="items-start"
          >
            <span className="min-w-0">
              <span className="block text-ui">Show BPM</span>
              <span className="block text-ui-sm text-text-dim">
                The tempo of the music your herzie dances to, and how far its
                beat has moved lately, next to the FPS.
              </span>
            </span>
          </Checkbox>
        </div>
      )}

      {tab === "Audio" && (
        <div className="mb-4 flex flex-col gap-3">
          <Checkbox
            checked={townSounds}
            onChange={(on) => {
              setSfxMuted(!on);
              setTownSounds(on);
            }}
            className="items-start"
          >
            <span className="min-w-0">
              <span className="block text-ui">Town sounds</span>
              <span className="block text-ui-sm text-text-dim">
                The Town's sound effects.
              </span>
            </span>
          </Checkbox>
        </div>
      )}

      {tab === "Debug" && (
        <>
          <div className="mb-4">
            <div className="mb-1.5 text-ui text-text-dim">Town</div>
            <label className="flex items-center gap-2 text-ui">
              <span className="shrink-0">Pixel size</span>
              <input
                type="range"
                min={PIXEL_SIZE_MIN}
                max={PIXEL_SIZE_MAX}
                step={1}
                value={pixelSize ?? defaultPixelSize()}
                onChange={(e) => setTownPixelSize(Number(e.target.value))}
                className="min-w-0 flex-1"
              />
              <span className="w-10 shrink-0 text-right tabular-nums text-text-dim">
                {pixelSize ?? defaultPixelSize()}px
              </span>
              <button
                type="button"
                className="btn"
                disabled={pixelSize === null}
                onClick={() => setTownPixelSize(null)}
              >
                Reset
              </button>
            </label>
            <div className="mt-0.5 text-ui-sm text-text-dim">
              Screen pixels per Town pixel. Unset, the game's own (
              {defaultPixelSize()}px).
            </div>
            <div className="mt-2 flex items-center gap-1 text-ui">
              <span className="mr-1 shrink-0">Teleport</span>
              {TELEPORTS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={cn(
                    "btn",
                    townMap.id === id
                      ? "border-cyan text-cyan"
                      : "border-[#555] text-text-dim",
                  )}
                  onClick={() => goToMap(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="mb-4">
            <div className="mb-1.5 text-ui text-text-dim">Debug</div>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                className="btn"
                onClick={() => herzies.testNotification()}
              >
                Test Notification
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => herzies.testActivity()}
              >
                Test Activity Log
              </button>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  const raw = await herzies.debugMediaRemoteNowPlaying();
                  let text: string;
                  if (raw === null) {
                    text =
                      "(null — no now playing data from adapter; is music playing?)";
                  } else {
                    try {
                      text = JSON.stringify(JSON.parse(raw), null, 2);
                    } catch {
                      text = raw;
                    }
                  }
                  console.log("[MediaRemote]", raw ?? null);
                  setMediaRemoteDebug(text);
                }}
              >
                MediaRemote JSON
              </button>
              <button
                type="button"
                className="btn"
                onClick={onPreviewOnboarding}
              >
                Preview Onboarding
              </button>
              <button type="button" className="btn" onClick={onPreviewLoading}>
                Preview Loading
              </button>
              <button
                type="button"
                className="btn"
                title="Puts this herzie back at the start of the new-player tutorial (the owner's account, or a local stack)"
                onClick={() => {
                  restartTutorial().catch((e: unknown) =>
                    notify(e instanceof Error ? e.message : String(e)),
                  );
                }}
              >
                Restart Tutorial
              </button>
              <button type="button" className="btn" onClick={onTestUpdateAlert}>
                Test Update Alert
              </button>
              <button type="button" className="btn" onClick={onTestWhatsNew}>
                Test What's New
              </button>
              <button
                type="button"
                className={cn(
                  "btn",
                  hasActiveEventOverride
                    ? "border-cyan text-cyan"
                    : "border-[#555] text-text-dim",
                )}
                onClick={onToggleActiveEventOverride}
              >
                {hasActiveEventOverride ? "Orphiez: On" : "Test Orphiez"}
              </button>
              <button
                type="button"
                className={cn(
                  "btn",
                  debugBossOverride
                    ? "border-red text-red"
                    : "border-[#555] text-text-dim",
                )}
                onClick={onToggleDebugBoss}
              >
                {debugBossOverride ? "Boss Fight: On" : "Test Boss Fight"}
              </button>
              <button
                type="button"
                className="btn border-[#555] text-text-dim"
                title="Drops a random item in front of you in the Town (nothing is granted)"
                onClick={() => debugDropLoot()}
              >
                Drop Test Loot
              </button>
              <button
                type="button"
                className="btn border-[#555] text-text-dim"
                title="Shows a made-up boss end screen in the Town: victory and defeat in turn"
                onClick={debugBossResults}
              >
                Test End Screen
              </button>
              <button
                type="button"
                className={cn(
                  "btn",
                  debugMerchantOverride
                    ? "border-yellow text-yellow"
                    : "border-[#555] text-text-dim",
                )}
                onClick={onToggleDebugMerchant}
              >
                {debugMerchantOverride ? "George: On" : "Test George"}
              </button>
              <button
                type="button"
                className={cn(
                  "btn",
                  debugTreatTraderOverride
                    ? "border-red text-red"
                    : "border-[#555] text-text-dim",
                )}
                onClick={onToggleDebugTreatTrader}
              >
                {debugTreatTraderOverride ? "Nandor: On" : "Test Nandor"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => onSpawnDebugDrop()}
              >
                Spawn Item Drop
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => onSpawnDebugDrop(true)}
              >
                Spawn Dice Drop
              </button>
            </div>
            {mediaRemoteDebug !== null && (
              <pre className="mt-2 max-h-40 overflow-auto rounded border border-white/15 bg-[#111] p-2 text-[10px] text-text-dim whitespace-pre-wrap break-all">
                {mediaRemoteDebug}
              </pre>
            )}
          </div>
          <div className="mb-4">
            <div className="mb-1.5 text-ui text-text-dim">Stage Preview</div>
            <div className="flex gap-1">
              {[null, 1, 2, 3].map((s) => (
                <button
                  key={s ?? "default"}
                  type="button"
                  className={cn(
                    "btn",
                    stageOverride === s
                      ? "border-cyan text-cyan"
                      : "border-[#555] text-text-dim",
                  )}
                  onClick={() => onStageOverride(s)}
                >
                  {s === null ? "Default" : `Stage ${s}`}
                </button>
              ))}
            </div>
          </div>
          <div className="mb-4">
            <div className="mb-1.5 text-ui text-text-dim">Class Preview</div>
            <div className="flex flex-wrap gap-1">
              {[null, ...CLASS_IDS].map((c) => (
                <button
                  key={c ?? "default"}
                  type="button"
                  className={cn(
                    "btn",
                    classOverride === c
                      ? "border-cyan text-cyan"
                      : "border-[#555] text-text-dim",
                  )}
                  onClick={() => onClassOverride(c)}
                >
                  {c === null ? "Default" : CLASS_DEFS[c].name}
                </button>
              ))}
              <button
                type="button"
                className="btn border-[#555] text-text-dim"
                onClick={onTestClassChoice}
              >
                Class Choice…
              </button>
            </div>
          </div>
        </>
      )}

      {availableUpdate && (
        <div className="mt-auto mb-4">
          <div className="mb-1.5 text-ui text-text-dim">Update</div>
          <div className="mb-1 text-ui text-green">
            Version {availableUpdate.version} available
          </div>
          {updateBlocked && (
            <div className="text-[10px] text-text-dim">
              {MOVE_TO_APPLICATIONS_HINT}
            </div>
          )}
          {!updateBlocked && installStatus.kind !== "installing" && (
            <button
              type="button"
              className="btn text-green"
              onClick={onInstallUpdate}
            >
              {installStatus.kind === "error"
                ? "Try again"
                : "Install & restart"}
            </button>
          )}
          {installStatus.kind === "installing" && (
            <div className="text-[10px] text-text-dim">
              {installStatus.total
                ? `Downloading ${Math.round(
                    (installStatus.downloaded / installStatus.total) * 100,
                  )}%`
                : "Installing..."}
            </div>
          )}
          {installStatus.kind === "error" && (
            <div className="text-[10px] text-red">
              Update failed: {installStatus.message}
            </div>
          )}
        </div>
      )}

      <div className="mt-auto mb-2">
        <button
          type="button"
          className="btn text-red"
          onClick={() => herzies.quit()}
        >
          Quit Herzies
        </button>
      </div>

      <div className="text-ui text-text-dim">
        Herzies Desktop v{state.version}
      </div>
    </View>
  );
}
