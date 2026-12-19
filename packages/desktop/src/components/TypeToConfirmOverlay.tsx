import { type ReactNode, useEffect, useRef, useState } from "react";
import { PromptOverlay } from "./PromptOverlay";

/**
 * A prompt for something that can't be taken back lightly: the red button
 * stays off until `expected` is typed out, letter for letter.
 *
 * `onConfirm` does it, and rejects with what to tell the player if it
 * couldn't; the prompt stays up with that under the field.
 */
export function TypeToConfirmOverlay({
  title,
  titleId,
  expected,
  ask,
  confirmLabel,
  busyLabel,
  onConfirm,
  onCancel,
  children,
}: {
  title: string;
  titleId: string;
  expected: string;
  /** What to type, as the line over the field says it. */
  ask: string;
  confirmLabel: string;
  busyLabel: string;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
  children: ReactNode;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);

  const matches = typed === expected;

  async function confirm() {
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (e) {
      setError(typeof e === "string" ? e : "That didn't work. Try again.");
      setBusy(false);
    }
  }

  return (
    <PromptOverlay
      title={title}
      titleId={titleId}
      onEscape={onCancel}
      escapeDisabled={busy}
      actions={[
        { label: "Cancel", onClick: onCancel, disabled: busy },
        {
          label: confirmLabel,
          colour: "text-red",
          onClick: confirm,
          busy,
          busyLabel,
          disabled: !matches || busy,
        },
      ]}
    >
      <div className="flex flex-col gap-2">
        {children}
        <label className="flex flex-col gap-1">
          <span className="text-text-dim">{ask}</span>
          <input
            ref={input}
            type="text"
            value={typed}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setTyped(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") confirm();
            }}
            className="input px-2 py-1.5 text-ui"
          />
        </label>
        {error && (
          <div className="text-red" role="alert">
            {error}
          </div>
        )}
      </div>
    </PromptOverlay>
  );
}
