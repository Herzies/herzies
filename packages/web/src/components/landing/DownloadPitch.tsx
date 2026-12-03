import { cn } from "@/lib/utils";
import { DownloadCta } from "./DownloadCta";

/** The logo, the one-line pitch and the download button, centred: the
 * front page's middle, and the about page's end. Its text takes the colour
 * it's given (`className`). */
export function DownloadPitch({ className }: { className?: string }) {
  return (
    <div className={cn("text-center", className)}>
      {/* biome-ignore lint/performance/noImgElement: Next serves app/icon.png at /icon.png; next/image adds nothing at this size. */}
      <img
        src="/icon.png"
        alt="Herzies"
        width={96}
        height={96}
        className="mx-auto mb-3 drop-shadow-[0_8px_16px_rgb(0_0_0/0.45)]"
      />
      <p className="text-[15px] font-bold">
        Your digital pet <br /> that grows by listening to music.
      </p>
      <DownloadCta />
    </div>
  );
}
