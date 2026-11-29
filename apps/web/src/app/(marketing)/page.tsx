import type { Metadata } from "next";
import { CopilotStory } from "@/components/landing/copilot-story";
import { Faq } from "@/components/landing/faq";
import { Hero } from "@/components/landing/hero";
import { Platform } from "@/components/landing/platform";
import { Principles } from "@/components/landing/principles";
import { StitchedLab } from "@/components/landing/stitched-lab";
import { TeamCards } from "@/components/landing/team-cards";
import { WorksAnywhere } from "@/components/landing/works-anywhere";
import { FinalCta } from "@/components/marketing/final-cta";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: { absolute: `${site.name}: ${site.tagline}` },
};

/**
 * Landing page. The first three sections follow designs/landing exactly (hero → platform →
 * "Build your team with clarity"); the rest extend the story in the same visual language.
 */
export default function HomePage() {
  return (
    <>
      <Hero />
      <Platform />
      <StitchedLab />
      <TeamCards />
      <WorksAnywhere />
      <CopilotStory />
      <Principles />
      <Faq />
      <FinalCta />
    </>
  );
}
