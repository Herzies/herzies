import { PromptOverlay } from "./PromptOverlay";

export const MOVE_TO_APPLICATIONS_HINT =
  "Herzies can't update itself while it runs from the installer or your Downloads folder. Quit Herzies, drag it into Applications, and open it from there.";

/**
 * In-app prompt when a new app version is available. "Update now" downloads,
 * installs, and relaunches directly — no extra trip through Settings. When
 * `blocked`, installing can't succeed where the app lives, so the prompt asks
 * the user to move it instead.
 */
export function UpdateAvailableOverlay({
  version,
  blocked = false,
  onUpdate,
  onLater,
  installing,
  progress,
  error,
}: {
  version: string;
  blocked?: boolean;
  onUpdate: () => void;
  onLater: () => void;
  installing: boolean;
  progress?: { downloaded: number; total: number | undefined };
  error?: string;
}) {
  const percent =
    progress?.total && progress.total > 0
      ? Math.round((progress.downloaded / progress.total) * 100)
      : null;

  if (blocked) {
    return (
      <PromptOverlay
        title="Update available"
        titleId="update-available-title"
        onEscape={onLater}
        actions={[{ label: "OK", colour: "text-purple", onClick: onLater }]}
      >
        Version <span className="font-bold text-text">{version}</span> is out.{" "}
        {MOVE_TO_APPLICATIONS_HINT}
      </PromptOverlay>
    );
  }

  return (
    <PromptOverlay
      title="Update available"
      titleId="update-available-title"
      onEscape={onLater}
      escapeDisabled={installing}
      actions={[
        {
          label: "Later",
          colour: "text-text-dim",
          onClick: onLater,
        },
        {
          label: error ? "Try again" : "Update now",
          colour: "text-purple",
          onClick: onUpdate,
          busy: installing,
          busyLabel:
            percent !== null ? `Downloading ${percent}%` : "Installing...",
        },
      ]}
    >
      {error ? (
        <>Update failed: {error}</>
      ) : (
        <>
          Version <span className="font-bold text-text">{version}</span> is
          ready to install. Update to get the latest features and fixes.
        </>
      )}
    </PromptOverlay>
  );
}
