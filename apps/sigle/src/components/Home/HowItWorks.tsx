import { IconArrowUpRight } from "@tabler/icons-react";
import { appConfig } from "@/config";

const STEPS = [
  {
    title: "Built for writing.",
    description:
      "A clean, distraction-free Markdown editor with drafts, SEO settings, and RSS. No clutter, no feeds, nothing in the way of your writing.",
  },
  {
    title: "You write it. You really own it.",
    description:
      "No platform lock-in. Every post is signed by your wallet and stays readable and verifiable outside Sigle, even if you move on or we shut down.",
  },
  {
    title: "Live forever. Literally.",
    description:
      "Every post is archived permanently on Arweave and timestamped on Bitcoin automatically. Verifiable proof of what you wrote and when, with no gas fees.",
  },
];

const LINKS = [
  {
    label: "How Sigle works",
    href: `${appConfig.docsUrl}/permanence/how-sigle-works`,
  },
  {
    label: "Verify a post yourself",
    href: `${appConfig.docsUrl}/permanence/verify-a-post`,
  },
];

export const HomeHowItWorks = () => (
  <section
    aria-labelledby="how-it-works-heading"
    className="mx-auto max-w-5xl px-4"
  >
    <h2 id="how-it-works-heading" className="sr-only">
      How it works
    </h2>
    <ol className="grid gap-10 border-t border-border pt-10 md:grid-cols-3 md:gap-8">
      {STEPS.map((step, index) => (
        <li key={step.title}>
          <span className="font-mono text-sm text-muted-foreground">
            0{index + 1}
          </span>
          <h3 className="mt-3 headline text-2xl">{step.title}</h3>
          <p className="mt-2 text-sm text-pretty text-muted-foreground">
            {step.description}
          </p>
        </li>
      ))}
    </ol>
    <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
      {LINKS.map((link) => (
        <a
          key={link.label}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline"
        >
          {link.label}
          <IconArrowUpRight size={14} aria-hidden="true" />
        </a>
      ))}
    </div>
  </section>
);
