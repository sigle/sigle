import type { Locator } from "@playwright/test";
import { expect } from "@playwright/test";
import { join } from "node:path";
import { WEB_ENV } from "./env";

/** A PNG of the website, which the tests upload. */
export const picturePath = join(
  import.meta.dirname,
  "../public/images/icon-192x192.png",
);

/** Where the e2e API serves the files uploaded to its test storage. */
export const STORAGE_URL = WEB_ENV.CDN_URL;

/** The browser decoded the image: it is displayed, not a broken image. */
export const expectImageLoaded = async (image: Locator): Promise<void> => {
  await expect(image).toBeVisible();

  await expect
    .poll(() =>
      image.evaluate((element: HTMLImageElement) => element.naturalWidth),
    )
    .toBeGreaterThan(0);
};
