"use client";

import { IconMoon, IconSun } from "@tabler/icons-react";
import { useTheme } from "next-themes";
import { usePathname } from "next/navigation";
import { usePostHog } from "posthog-js/react";
import { Suspense, useLayoutEffect } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { appConfig } from "@/config";
import { useIsClient } from "@/hooks/useIsClient";
import { useStacksLogin } from "@/hooks/useStacksLogin";
import { LogoImage } from "@/images/Logo";
import { useSession } from "@/lib/auth-hooks";
import { NextLink } from "../Shared/NextLink";
import { UserDropdown } from "./UserDropdown";

export const Header = () => {
  const posthog = usePostHog();
  const pathname = usePathname();
  const isClient = useIsClient();
  const { login } = useStacksLogin();
  const { data: session } = useSession();
  const { resolvedTheme, setTheme } = useTheme();

  // Next.js has a problem with the scroll position when changing pages
  // https://github.com/vercel/next.js/issues/49427
  useLayoutEffect(() => {
    document.documentElement.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [pathname]);

  const onThemeChange = () => {
    const newTheme = resolvedTheme === "dark" ? "light" : "dark";
    setTheme(newTheme);
    posthog.capture("theme_change", { theme: newTheme });
  };

  return (
    <header className="sticky top-0 z-20 flex h-(--header-height) items-center justify-between border-b border-border bg-background px-4 md:px-[60px]">
      <div className="flex items-center gap-6">
        <NextLink href="/" aria-label="Sigle home">
          <LogoImage height={28} />
        </NextLink>
      </div>
      {!session ? (
        <div className="flex items-center gap-5">
          <nav
            aria-label="Primary"
            className="hidden items-center gap-5 sm:flex"
          >
            <a
              href={appConfig.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              Docs
            </a>
            <a
              href={appConfig.githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              GitHub
            </a>
          </nav>
          <Button onClick={login}>Connect wallet</Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={onThemeChange}
            aria-label={
              isClient && resolvedTheme === "dark"
                ? "Switch to light mode"
                : "Switch to dark mode"
            }
          >
            {/* To avoid hydratation issues we always render the sun icon on the server */}
            {!isClient || resolvedTheme === "light" ? (
              <IconSun size={16} aria-hidden="true" />
            ) : (
              <IconMoon size={16} aria-hidden="true" />
            )}
          </Button>
        </div>
      ) : null}
      {session ? (
        <div className="flex items-center gap-5">
          <NextLink href="/dashboard" className={buttonVariants()}>
            Dashboard
          </NextLink>
          <Suspense fallback={null}>
            <UserDropdown />
          </Suspense>
        </div>
      ) : null}
    </header>
  );
};
