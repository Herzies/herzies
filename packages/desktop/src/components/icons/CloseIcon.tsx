import { PixelIcon } from "@herzies/shared";

// An X, hand-drawn as a 16x16 bitmap with 2px strokes to match the
// SearchIcon it stands in for (see DuplicatesIcon for why 2px).
const CLOSE = [
  "................",
  "................",
  "..##........##..",
  "..###......###..",
  "...###....###...",
  "....###..###....",
  ".....######.....",
  "......####......",
  "......####......",
  ".....######.....",
  "....###..###....",
  "...###....###...",
  "..###......###..",
  "..##........##..",
  "................",
  "................",
];

export function CloseIcon({ className }: { className?: string }) {
  return <PixelIcon grid={CLOSE} className={className} />;
}
