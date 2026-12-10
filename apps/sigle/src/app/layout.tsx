import "./globals.css";
import type { Metadata } from "next";
import { env } from "@/env";
import { cn } from "@/lib/cn";
import { inter, newsreader } from "./fonts";
import { Providers } from "./providers";

const SITE_TITLE = "Sigle — Web3 writing platform for Web3 writers";
const SITE_DESCRIPTION =
  "Open-source blogging for Web3 creators, crypto analysts, builders and more. Publish permanently under your .btc name — nobody can alter or erase your work.";

export const metadata: Metadata = {
  metadataBase: new URL(env.NEXT_PUBLIC_APP_URL),
  applicationName: "Sigle",
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: "Sigle",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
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
