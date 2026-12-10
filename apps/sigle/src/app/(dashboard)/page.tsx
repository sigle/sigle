import type { Metadata } from "next";
import { HomeCommunitySection } from "@/components/Home/Community";
import { HomeFaq } from "@/components/Home/Faq";
import { HomeHero } from "@/components/Home/Hero";
import { HomeHowItWorks } from "@/components/Home/HowItWorks";
import { HomePlans } from "@/components/Home/Plans";
import { appConfig } from "@/config";
import { env } from "@/env";

const isMainnet = env.NEXT_PUBLIC_STACKS_ENV === "mainnet";

// Set here rather than in the root layout, so posts and profiles don't
// inherit the homepage's title, description, and URL in link previews.
export const metadata: Metadata = {
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    siteName: "Sigle",
    title: appConfig.siteTitle,
    description: appConfig.siteDescription,
    url: "/",
  },
  robots: {
    index: isMainnet,
    follow: isMainnet,
  },
};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      name: "Sigle",
      url: env.NEXT_PUBLIC_APP_URL,
      description: appConfig.siteDescription,
    },
    {
      "@type": "SoftwareApplication",
      name: "Sigle",
      applicationCategory: "WebApplication",
      operatingSystem: "Any",
      url: env.NEXT_PUBLIC_APP_URL,
      isAccessibleForFree: true,
      license: "https://opensource.org/licenses/MIT",
      sameAs: [appConfig.githubUrl, appConfig.twitterUrl, appConfig.discordUrl],
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
    },
  ],
};

export default function Home() {
  return (
    <main className="pb-24">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData).replaceAll(
            "<",
            String.raw`\u003c`,
          ),
        }}
      />
      <HomeHero />
      <HomeHowItWorks />
      <HomePlans />
      <HomeFaq />
      <HomeCommunitySection />
    </main>
  );
}
