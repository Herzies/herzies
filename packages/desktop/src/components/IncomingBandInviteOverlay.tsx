import { BAND, type BandInvite, bandLevel } from "@herzies/shared";
import { PromptOverlay } from "./PromptOverlay";

/**
 * In-app prompt when a band invite arrives: to join a band, or to sign a
 * charter. Dismissing without responding leaves the invite in the Friends →
 * Requests tab.
 */
export function IncomingBandInviteOverlay({
  invite,
  busy,
  error,
  onJoin,
  onDecline,
  onDismiss,
}: {
  invite: BandInvite;
  busy: "join" | "decline" | null;
  /** Why the server refused the answer; the prompt stays open with it. */
  error: string | null;
  onJoin: () => void;
  onDecline: () => void;
  onDismiss: () => void;
}) {
  const charter = !invite.founded;
  return (
    <PromptOverlay
      title={charter ? "Charter" : "Band invite"}
      titleId="incoming-band-invite-title"
      onEscape={onDismiss}
      escapeDisabled={busy !== null}
      actions={[
        {
          label: "Decline",
          colour: "text-text-dim",
          onClick: onDecline,
          busy: busy === "decline",
          busyLabel: "Declining…",
        },
        {
          label: charter ? "Sign" : "Join",
          colour: "text-green",
          onClick: onJoin,
          busy: busy === "join",
          busyLabel: charter ? "Signing…" : "Joining…",
        },
      ]}
    >
      <span className="font-bold text-text">{invite.from}</span>{" "}
      {charter ? "asks you to sign the charter for" : "invites you to join"}{" "}
      <span className="font-bold text-text">"{invite.name}"</span>{" "}
      <span className="text-[9px] tracking-[0.08em] text-text-dim">
        {invite.tag}
      </span>
      .
      <div className="mt-1 text-ui-sm text-text-dim">
        {charter
          ? `${invite.members - 1}/${BAND.signers} signatures so far`
          : `Lv. ${bandLevel(invite.xp)} · ${invite.members}/${BAND.maxMembers} members`}
      </div>
      {error && <div className="mt-1 text-ui text-red">{error}</div>}
    </PromptOverlay>
  );
}
