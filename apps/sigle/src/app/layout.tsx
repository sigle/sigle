import "./globals.css";
import type { Metadata } from "next";
import { env } from "@/env";
import { cn } from "@/lib/cn";
import { inter, newsreader } from "./fonts";
import { Providers } from "./providers";

export const metadata: Metadata = {
  metadataBase: new URL(env.NEXT_PUBLIC_APP_URL),
  applicationName: "Sigle",
  title: "Sigle — Open-Source Blogging for Web3 Writers",
  description:
    "Minimalist, open-source blogging platform for Web3 writers. Sign posts with a Stacks wallet, archive permanently on Arweave, and timestamp on Bitcoin.",
  openGraph: {
    type: "website",
    siteName: "Sigle",
    title: "Sigle — Open-Source Blogging for Web3 Writers",
    description:
      "Minimalist, open-source blogging platform for Web3 writers. Sign posts with a Stacks wallet, archive permanently on Arweave, and timestamp on Bitcoin.",
    url: "/",
  },
  robots: {
    follow: false,
    index: false,
  },
  twitter: {
    creator: "@sigleapp",
    site: "@sigleapp",
    card: "summary_large_image",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // TODO this can be passed down to the SessionProvider component
  // That way we would get get ssr with the session properly hydrated
  // However, Next.js doesn't allow client component to access cookies on the server
  // See https://github.com/vercel/next.js/discussions/60640
  // const session = await auth();

  return (
    <html lang="en" suppressHydrationWarning>
      <body
        // oxlint-disable-next-line better-tailwindcss/no-unknown-classes
        className={cn(inter.className, newsreader.variable, "root antialiased")}
        suppressHydrationWarning
      >
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
