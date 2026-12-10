import type { Metadata } from "next";
import { HomeCommunitySection } from "@/components/Home/Community";
import { HomeFaq } from "@/components/Home/Faq";
import { HomeHero } from "@/components/Home/Hero";
import { HomeHowItWorks } from "@/components/Home/HowItWorks";
import { HomePlans } from "@/components/Home/Plans";
import { appConfig } from "@/config";

// Set here rather than in the root layout, so posts and profiles don't
// inherit the homepage's title, description, and URL in link previews.
export const metadata: Metadata = {
  openGraph: {
    type: "website",
    siteName: "Sigle",
    title: appConfig.siteTitle,
    description: appConfig.siteDescription,
    url: "/",
  },
};

export default function Home() {
  return (
    <main className="pb-24">
      <HomeHero />
      <HomeHowItWorks />
      <HomePlans />
      <HomeFaq />
      <HomeCommunitySection />
    </main>
  );
}
