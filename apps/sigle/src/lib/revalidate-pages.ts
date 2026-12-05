"use server";

import { revalidatePath } from "next/cache";

// The post and profile pages are cached for a minute (their `revalidate`).
// After an author changes them, these expire them, so the next visit renders
// them again and shows the change at once. Anyone can call a server action:
// a call costs at most the renders every visit cost without the cache.

/**
 * After a post is published, hidden or shown again: its page, and the profile
 * of its author, which lists it.
 */
export async function revalidatePostPages(
  postId: string,
  authorAddress: string | undefined,
) {
  revalidatePath(`/p/${postId}`);

  if (authorAddress) {
    revalidatePath(`/u/${authorAddress}`);
  }
}

/**
 * After a profile changes: the profile, and the page of every post, which
 * shows its author.
 */
export async function revalidateProfilePages(address: string) {
  revalidatePath(`/u/${address}`);
  // The pattern includes the route group, as the pages cached tags do.
  revalidatePath("/(dashboard)/p/[postId]", "page");
}
