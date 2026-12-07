import type { RenderResult } from "mermaid";
import { use, useId, useSyncExternalStore } from "react";

// Adapted from https://fumadocs.dev/docs/astro/markdown/mermaid, renders in the
// browser and follows the light/dark theme.
export function Mermaid({ chart }: { chart: string }) {
  // `false` on the server and during hydration
  const isClient = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  if (!isClient) {
    return null;
  }
  return <MermaidContent chart={chart} />;
}

const importMermaid = () => import("mermaid");
let mermaidModule: ReturnType<typeof importMermaid> | undefined;
const renders = new Map<string, Promise<RenderResult>>();

function loadMermaid() {
  mermaidModule ??= importMermaid();
  return mermaidModule;
}

function renderChart(
  render: () => Promise<RenderResult>,
  key: string,
): Promise<RenderResult> {
  let result = renders.get(key);
  if (!result) {
    result = render();
    renders.set(key, result);
  }
  return result;
}

function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: ["class"] });
  return () => observer.disconnect();
}

function MermaidContent({ chart }: { chart: string }) {
  const id = useId();
  const theme = useSyncExternalStore(subscribeTheme, () =>
    document.documentElement.classList.contains("dark") ? "dark" : "default",
  );
  const { default: mermaid } = use(loadMermaid());

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "loose",
    fontFamily: "inherit",
    themeCSS: "margin: 1.5rem auto 0;",
    theme,
  });

  const { svg, bindFunctions } = use(
    renderChart(() => mermaid.render(id, chart), `${chart}-${theme}`),
  );

  return (
    <div
      ref={(container) => {
        if (container) {
          bindFunctions?.(container);
        }
      }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
