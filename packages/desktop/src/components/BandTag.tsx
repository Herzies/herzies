import { cn } from "../lib/utils";

/** A band's tag before a herzie's name in a list (friends, the
 * leaderboard): small and dim, green when it's the viewer's own band. */
export function BandTag({ tag, own }: { tag: string; own: boolean }) {
  return (
    <span
      className={cn(
        "shrink-0 text-[9px] tracking-[0.08em]",
        own ? "text-green" : "text-text-dim",
      )}
    >
      {tag}
    </span>
  );
}
