import type { SerializedPageTree } from "fumadocs-core/source/client";
import type { TOCItemType } from "fumadocs-core/toc";
import { useFumadocsLoader } from "fumadocs-core/source/client";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import {
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from "fumadocs-ui/layouts/docs/page";
import type { ProviderProps } from "@/components/provider";
import { Provider } from "@/components/provider";
import { baseOptions } from "@/lib/layout.shared";

export interface DocsProps extends ProviderProps {
  tree: SerializedPageTree;
  title: string;
  description?: string;
  toc: Array<TOCItemType>;
  editUrl: string;
  markdownUrl: string;
  githubUrl: string;
  /** ISO date of the page's last commit */
  lastModified?: string;
}

const year = new Date().getFullYear();

/**
 * The React island of docs pages, the content is passed as children.
 */
export function Docs({
  tree,
  title,
  description,
  toc,
  editUrl,
  markdownUrl,
  githubUrl,
  lastModified,
  children,
  ...props
}: DocsProps) {
  const data = useFumadocsLoader({ tree });

  return (
    <Provider {...props}>
      <DocsLayout {...baseOptions()} tree={data.tree}>
        <DocsPage toc={toc}>
          <DocsTitle>{title}</DocsTitle>
          <DocsDescription>{description}</DocsDescription>
          <div className="-mt-4 flex flex-row items-center gap-2 border-b pb-6">
            <MarkdownCopyButton markdownUrl={markdownUrl} />
            <ViewOptionsPopover
              markdownUrl={markdownUrl}
              githubUrl={githubUrl}
            />
          </div>
          {children}
          <div className="mt-8 flex flex-wrap items-center justify-between gap-x-12 gap-y-3 text-sm text-fd-muted-foreground">
            <a
              href={editUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="hover:text-fd-accent-foreground"
            >
              Edit this page
            </a>
            {lastModified ? (
              <p>
                Last updated:{" "}
                {new Date(lastModified).toLocaleDateString("en-US", {
                  dateStyle: "medium",
                  // The build and the browser must render the same date.
                  timeZone: "UTC",
                })}
              </p>
            ) : null}
            <p>MIT {year} © Sigle.</p>
          </div>
        </DocsPage>
      </DocsLayout>
    </Provider>
  );
}
