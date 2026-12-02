import type { Metadata, Viewport } from "next";
import { AboutSections } from "@/components/about/AboutSections";
import { SkyClouds } from "@/components/about/SkyClouds";
import { DownloadSection } from "@/components/landing/DownloadSection";

export const metadata: Metadata = {
  title: "About",
  description:
    "Herzies is a nostalgic blend of virtual pet keeping and rpg games, with music listening on top.",
};

/** The sky this page sits in (--color-sky in globals.css). */
export const viewport: Viewport = {
  themeColor: "#a9cbe8",
  colorScheme: "light",
};

export default function AboutPage() {
  return (
    // Full width, so the clouds cross the whole window; the words keep to
    // the middle.
    <div data-sky="" className="relative w-full">
      <SkyClouds />
      <div className="mx-auto flex max-w-[900px] flex-col gap-24 px-4 py-12 sm:px-6 md:gap-32 md:py-20">
        <section className="mx-auto max-w-2xl text-center">
          <h1 className="mb-6 text-3xl font-bold text-purple md:text-5xl">
            Herzies
          </h1>
          <p className="text-lg leading-relaxed text-text md:text-xl">
            Your digital pet that grows by listening to music.
          </p>
        </section>

        <AboutSections />
      </div>
      <DownloadSection />
    </div>
  );
}
