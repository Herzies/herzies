import Container from "@/components/container";
import { DownloadPitch } from "./DownloadPitch";
import { WorksWith } from "./WorksWith";

/** The first screen, over the live Town (see TownBackdrop): the logo, the
 * one-line pitch and the download button in the middle, and the players it
 * works with right above the footer.
 * `data-overlay-header` lays the site header over it and `data-town` the
 * footer (see globals.css): the page fits without scrolling. */
export function Hero() {
  return (
    <section
      data-overlay-header=""
      data-town=""
      className="relative flex flex-1 w-full items-center justify-center overflow-x-clip px-4 py-16 sm:px-6"
    >
      <h1 className="sr-only">
        Herzies — Your digital pet that grows by listening to music
      </h1>

      {/* In the middle of the screen, over the Town. */}
      <DownloadPitch className="text-white [text-shadow:0_1px_3px_rgb(0_0_0/0.55)]" />

      {/* Right above the footer, which lies over the bottom of the Town: on
       * wide screens in line with its left end (its text sits 1rem into its
       * box, see .chrome), centred on phones. */}
      <Container className="absolute inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.5rem)]">
        <WorksWith className="px-4 text-[11px] text-white/85 [text-shadow:0_1px_3px_rgb(0_0_0/0.55)] md:justify-start [&_svg]:drop-shadow-[0_1px_2px_rgb(0_0_0/0.45)]" />
      </Container>
    </section>
  );
}
