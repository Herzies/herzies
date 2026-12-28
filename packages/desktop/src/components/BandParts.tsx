import { bandLevelProgress } from "@herzies/shared";
import { useState } from "react";
import { cn, formatAmount } from "../lib/utils";
import { SegmentBar } from "./SegmentBar";

/** A section's heading in the band window, as the Quests window's. */
export const BAND_SECTION =
  "mb-1.5 text-[10px] tracking-wider text-text-dim uppercase";

/** How far a band at `xp` is through its level: the bar, and the XP into
 * the level over what it takes at its right. The band window's header and
 * Pepper's Town Hall both draw this one. */
export function BandLevelBar({
  xp,
  className,
}: {
  xp: number;
  className?: string;
}) {
  const progress = bandLevelProgress(xp);
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <SegmentBar className="flex-1" progress={progress.share} />
      <span className="shrink-0 text-ui-sm text-text-dim">
        {progress.needed === null
          ? "Top level"
          : `${formatAmount(progress.into)} / ${formatAmount(progress.needed)}`}
      </span>
    </div>
  );
}

/** A button for something that can't be taken back: pressed, it swaps to
 * "Yes, …" in red beside Cancel, as "Remove friend" does on a profile. */
export function ConfirmButton({
  label,
  confirmLabel,
  busyLabel,
  busy,
  disabled = false,
  onConfirm,
}: {
  label: string;
  /** "Yes, leave". */
  confirmLabel: string;
  /** Shown, disabled, while the call is in flight. */
  busyLabel: string;
  busy: boolean;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  if (busy) {
    return (
      <button type="button" className="btn text-red" disabled>
        {busyLabel}
      </button>
    );
  }
  if (!confirming || disabled) {
    return (
      <button
        type="button"
        className="btn text-red"
        disabled={disabled}
        onClick={() => setConfirming(true)}
      >
        {label}
      </button>
    );
  }
  return (
    <div className="flex gap-1.5">
      <button
        type="button"
        className="btn text-red"
        onClick={() => {
          setConfirming(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>
      <button
        type="button"
        className="btn"
        onClick={() => setConfirming(false)}
      >
        Cancel
      </button>
    </div>
  );
}
