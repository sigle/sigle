import type { SerializedPageTree } from "fumadocs-core/source/client";
import type { TOCItemType } from "fumadocs-core/toc";
import { useFumadocsLoader } from "fumadocs-core/source/client";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import {
  DocsDescription,
  DocsPage,
  DocsTitle,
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
