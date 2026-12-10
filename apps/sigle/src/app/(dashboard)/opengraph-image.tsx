import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ArweaveLogo } from "@/images/ArweaveLogo";
import { BitcoinLogo } from "@/images/BitcoinLogo";
import { LogoImage } from "@/images/Logo";

export const alt = "Sigle | Web3 writing platform for Web3 writers";

export const size = {
  width: 1200,
  height: 630,
};

export const contentType = "image/png";

// The fonts of the site: Newsreader for the title, Inter for the rest.
const fontsDirectory = join(process.cwd(), "assets/fonts");

const [newsreaderMedium, interMedium] = await Promise.all([
  readFile(join(fontsDirectory, "Newsreader-Medium.ttf")),
  readFile(join(fontsDirectory, "Inter-Medium.ttf")),
]);

const COLORS = {
  foreground: "#0a0a0a",
  muted: "#737373",
  border: "#e5e5e5",
};

export default function Image() {
  return new ImageResponse(
    <div
      tw="flex h-full w-full flex-col justify-between bg-white px-20 py-18"
      style={{ color: COLORS.foreground, fontFamily: "Inter" }}
    >
      <LogoImage width={93} height={35} />

      <div
        style={{
          display: "block",
          fontFamily: "Newsreader",
          fontSize: 88,
          fontWeight: 500,
          letterSpacing: "-0.02em",
          lineHeight: 1.06,
          textWrap: "balance",
        }}
      >
        Web3 writing platform for Web3 writers
      </div>

      <div
        tw="flex items-center justify-between pt-8"
        style={{ borderTop: `1px solid ${COLORS.border}` }}
      >
        <div tw="text-3xl" style={{ fontWeight: 500, color: COLORS.muted }}>
          sigle.io
        </div>
        <div tw="flex items-center">
          <ArweaveLogo width={44} height={44} color={COLORS.muted} />
          <div tw="flex ml-4">
            <BitcoinLogo width={44} height={44} color={COLORS.muted} />
          </div>
        </div>
      </div>
    </div>,
    {
      ...size,
      fonts: [
        { name: "Newsreader", data: newsreaderMedium, weight: 500 },
        { name: "Inter", data: interMedium, weight: 500 },
      ],
    },
  );
}
