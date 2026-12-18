import { PixelIcon } from "@herzies/shared";

// A magnifying glass — the conventional "search" glyph, hand-drawn as a 16x16
// bitmap with 2px strokes to match the DuplicatesIcon and SortIcon beside it
// (see DuplicatesIcon for why 2px).
const SEARCH = [
  "................",
  "...######.......",
  "..########......",
  ".###....###.....",
  ".##......##.....",
  ".##......##.....",
  ".##......##.....",
  ".##......##.....",
  ".###....###.....",
  "..#########.....",
  "...#########....",
  ".........####...",
  "..........####..",
  "...........####.",
  "............###.",
  "................",
];

export function SearchIcon({ className }: { className?: string }) {
  return <PixelIcon grid={SEARCH} className={className} />;
}
