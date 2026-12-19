import { Sky, validateName } from "@herzies/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../lib/utils";
import { herzies, useWindowVisible } from "../tauri-bridge";
import {
  cancelHatch,
  closeHatchPreview,
  failHatch,
  pressHatch,
  useHatch,
} from "./town/hatch";

/** The stars: the Starfield's, over the whole window. */
const SKY_SIZE = 5;
/** They thin out toward the bottom, where the name and the button are. */
const SKY_FADE =
  "linear-gradient(to bottom, black 0%, black 65%, transparent 100%)";

function useWindowSize() {
  const [size, setSize] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  useEffect(() => {
    const update = () =>
      setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return size;
}

/**
 * The night a herzie hatches under (town/hatch): stars across the window,
 * under the world's canvas (where Home's own sky goes), so the hole and the
 * herzie are drawn over them. `fading`: the hatching's over, and they go.
 */
export function HatchSky({ fading }: { fading: boolean }) {
  const seed = useMemo(
    () => `night-${Math.random().toString(36).slice(2, 10)}`,
    [],
  );
  const { width, height } = useWindowSize();
  const visible = useWindowVisible();
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none fixed inset-0 z-0 overflow-hidden transition-opacity duration-1000",
        fading && "opacity-0",
      )}
      style={{ WebkitMaskImage: SKY_FADE, maskImage: SKY_FADE }}
    >
      <Sky
        userId={seed}
        variant="stars"
        size={SKY_SIZE}
        cols={Math.ceil(width / (SKY_SIZE * 0.6))}
        rows={Math.ceil(height / (SKY_SIZE * 1.35))}
        paused={!visible || fading}
      />
    </div>
  );
}

/**
 * A new herzie's name, and the button that hatches it: all there is on
 * screen, over Home, until the herzie's out (town/hatch). Hatch opens the
 * hole and asks the server for the herzie; the app's state brings it, and
 * the hole lets it go. A name the server won't have shuts the hole, and
 * the name's asked for again.
 *
 * In the settings' preview nothing's asked of the server: the player's own
 * herzie hatches again.
 *
 * Another herzie, beside the one being played (from the Select herzie
 * screen), is named here too: Cancel, where Logout is, calls it off.
 */
export function HatchForm() {
  const { phase, preview, another } = useHatch();
  const naming = phase === "naming";
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (naming) inputRef.current?.focus();
  }, [naming]);

  const trimmed = name.trim();
  const clientError = trimmed === "" ? null : validateName(trimmed);
  const canSubmit = trimmed !== "" && !clientError && naming;

  async function submit() {
    if (!canSubmit) return;
    setError(null);
    pressHatch();
    if (preview) return;
    try {
      await herzies.registerHerzie(trimmed, another);
    } catch (e) {
      failHatch();
      setError(typeof e === "string" ? e : "Something went wrong. Try again.");
    }
  }

  return (
    <div
      className={cn(
        "pointer-events-none fixed inset-0 z-70 transition-opacity duration-300",
        !naming && "opacity-0",
      )}
    >
      <div
        className={cn(
          "absolute inset-x-3 top-3 flex justify-between",
          naming && "[&_button]:pointer-events-auto",
        )}
      >
        {preview ? (
          <span />
        ) : another ? (
          <button
            type="button"
            onClick={cancelHatch}
            className="btn px-2 py-1 text-ui text-text-dim"
          >
            Cancel
          </button>
        ) : (
          <button
            type="button"
            disabled={loggingOut}
            onClick={async () => {
              setLoggingOut(true);
              await herzies.logout();
            }}
            className="btn px-2 py-1 text-ui text-text-dim"
          >
            {loggingOut ? "Logging out..." : "Logout"}
          </button>
        )}
        {preview && (
          <button
            type="button"
            onClick={closeHatchPreview}
            aria-label="Close preview"
            className="h-[22px] w-[22px] cursor-pointer border border-[#555] bg-transparent p-0 text-xs leading-none text-text-dim"
          >
            ×
          </button>
        )}
      </div>

      {/* Under the herzie's feet, where it'll stand. */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-12 flex flex-col items-center gap-4",
          naming && "pointer-events-auto",
        )}
      >
        <div className="text-center text-ui text-text-dim">
          {another ? "Name your new herzie" : "Name your herzie"}
        </div>

        <input
          ref={inputRef}
          type="text"
          placeholder="herzie name"
          maxLength={20}
          value={name}
          disabled={!naming}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          className="input w-[220px] px-3 py-2 text-center text-ui-lg"
        />

        <button
          type="button"
          className={cn(
            "btn px-6 py-2 text-ui-lg",
            canSubmit ? "text-green opacity-100" : "text-text-dim opacity-60",
          )}
          disabled={!canSubmit}
          onClick={submit}
        >
          Hatch
        </button>

        {/* Under the button, out of the flow: it moves nothing. */}
        {(clientError || error) && (
          <div className="absolute inset-x-6 top-full mt-2 text-center text-ui text-red">
            {error ?? clientError}
          </div>
        )}
      </div>
    </div>
  );
}
