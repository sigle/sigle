import crypto from "node:crypto";

export const LEGACY_IMAGE_SCHEME = "sigle-legacy-image://";

export type ImageUrlResolver = (rawUrl: string) => string | null;

const DATA_IMAGE_URI_REGEX =
  /^data:image\/([a-z0-9.+-]+)(?:;[a-z0-9=+-]+)*;base64,([A-Za-z0-9+/=\s]+)$/i;

const MIME_TO_EXT = new Map<string, string>([
  ["jpeg", "jpg"],
  ["jpg", "jpg"],
  ["png", "png"],
  ["gif", "gif"],
  ["webp", "webp"],
  ["avif", "avif"],
  ["svg+xml", "svg"],
  ["svg", "svg"],
]);

const VALID_IMAGE_EXTS = new Set([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "svg",
  "avif",
]);

export function decodeDataImageUri(
  uri: string,
): { readonly buffer: Buffer; readonly ext: string } | null {
  const match = DATA_IMAGE_URI_REGEX.exec(uri.trim());

  if (!match) {
    return null;
  }

  const subtype = (match[1] ?? "").toLowerCase();
  const base64Payload = (match[2] ?? "").replaceAll(/\s+/g, "");

  if (!base64Payload) {
    return null;
  }

  const buffer = Buffer.from(base64Payload, "base64");

  if (buffer.length === 0) {
    return null;
  }

  const ext = detectImageExtension(buffer, undefined, subtype);

  return { buffer, ext };
}

/**
 * Infers a normalized file extension from magic bytes, falling back to MIME
 * subtype or original filename extension.
 */
export function detectImageExtension(
  buffer: Uint8Array,
  filename?: string,
  mimeSubtype?: string,
): string {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return "png";
  }

  // JPEG: FF D8 FF
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "jpg";
  }

  // GIF: GIF87a / GIF89a
  if (
    buffer.length >= 6 &&
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38
  ) {
    return "gif";
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return "webp";
  }

  // SVG: starts with optional whitespace + `<svg` or `<?xml`
  const head = Buffer.from(buffer.subarray(0, 128))
    .toString("utf8")
    .trimStart();

  if (
    head.startsWith("<svg") ||
    (head.startsWith("<?xml") && head.includes("<svg"))
  ) {
    return "svg";
  }

  if (mimeSubtype) {
    const mapped = MIME_TO_EXT.get(mimeSubtype.toLowerCase());

    if (mapped) {
      return mapped;
    }
  }

  if (filename) {
    const dotIndex = filename.lastIndexOf(".");

    if (dotIndex !== -1) {
      const ext = filename.slice(dotIndex + 1).toLowerCase();

      if (VALID_IMAGE_EXTS.has(ext)) {
        return ext === "jpeg" ? "jpg" : ext;
      }
    }
  }

  return "bin";
}

export function hashPhotoFilename(buffer: Uint8Array, ext: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(buffer)
    .digest("hex")
    .slice(0, 16);

  return `${hash}.${ext}`;
}

export function formatMarkdownDestination(url: string): string {
  return url
    .replaceAll(/[\\()]/g, String.raw`\$&`)
    .replaceAll(/\s/g, encodeURIComponent);
}

function wrapInlineMark(text: string, marker: string): string {
  if (!text.trim()) {
    return text;
  }

  const leadingMatch = /^\s*/.exec(text);
  const trailingMatch = /\s*$/.exec(text);
  const leading = leadingMatch?.[0] ?? "";
  const trailing = trailingMatch?.[0] ?? "";
  const inner = text.slice(leading.length, text.length - trailing.length);

  return `${leading}${marker}${inner}${marker}${trailing}`;
}

function formatInlineCode(text: string): string {
  if (!text) {
    return "";
  }

  const longestRun = Math.max(
    0,
    ...Array.from(text.matchAll(/`+/g), (match) => match[0].length),
  );
  const fence = "`".repeat(longestRun + 1);
  const needsPadding = text.startsWith("`") || text.endsWith("`");

  return needsPadding ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function formatCodeBlock(code: string, language?: string): string {
  const cleaned = code.replace(/\n+$/, "");
  const longestRun = Math.max(
    2,
    ...Array.from(cleaned.matchAll(/`+/g), (match) => match[0].length),
  );
  const fence = "`".repeat(longestRun + 1);
  const lang = language?.trim().replaceAll(/[^a-zA-Z0-9_+-]/g, "") ?? "";

  return `${fence}${lang}\n${cleaned}\n${fence}`;
}

function formatBlockquote(content: string): string {
  const lines = content.trim().split("\n");

  return lines.map((line) => (line.trim() ? `> ${line}` : ">")).join("\n");
}

function formatMarkdownImage(
  src: string,
  alt?: string,
  title?: string,
): string {
  const cleanAlt = (alt ?? "")
    .replaceAll(/[\r\n]+/g, " ")
    .replaceAll("]", String.raw`\]`);
  const dest = formatMarkdownDestination(src);
  const cleanTitle = title?.trim().replaceAll('"', String.raw`\"`);

  return cleanTitle
    ? `![${cleanAlt}](${dest} "${cleanTitle}")`
    : `![${cleanAlt}](${dest})`;
}

function formatGfmTable(rows: ReadonlyArray<ReadonlyArray<string>>): string {
  if (rows.length === 0) {
    return "";
  }

  const colCount = Math.max(...rows.map((row) => row.length));

  if (colCount === 0) {
    return "";
  }

  const normalizeRow = (row: ReadonlyArray<string>): string => {
    const cells: Array<string> = [];

    for (let i = 0; i < colCount; i++) {
      const cell = (row[i] ?? "")
        .replaceAll(/\r?\n/g, " ")
        .replaceAll("|", String.raw`\|`)
        .trim();
      cells.push(cell);
    }

    return `| ${cells.join(" | ")} |`;
  };

  const header = normalizeRow(rows[0] ?? []);
  const separator = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const body = rows.slice(1).map(normalizeRow);

  return [header, separator, ...body].join("\n");
}

function normalizeMarkdownOutput(raw: string): string {
  return raw
    .replaceAll("\r\n", "\n")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------------------
// Slate v1 JSON -> Markdown
// ---------------------------------------------------------------------------

interface SlateMark {
  readonly type?: string;
}

interface SlateLeaf {
  readonly text?: string;
  readonly marks?: ReadonlyArray<SlateMark>;
}

interface SlateNodeData {
  readonly href?: string;
  readonly src?: string;
  readonly alt?: string;
  readonly url?: string;
  readonly emoji?: string;
  readonly language?: string;
}

interface SlateNode {
  readonly object?: string;
  readonly type?: string;
  readonly text?: string;
  readonly marks?: ReadonlyArray<SlateMark>;
  readonly leaves?: ReadonlyArray<SlateLeaf>;
  readonly nodes?: ReadonlyArray<SlateNode>;
  readonly data?: SlateNodeData;
}

function applySlateMarks(
  text: string,
  marks: ReadonlyArray<SlateMark> | undefined,
): string {
  if (!text || !marks || marks.length === 0) {
    return text;
  }

  const markSet = new Set(
    marks
      .map((mark) => mark.type)
      .filter((type): type is string => typeof type === "string"),
  );

  if (markSet.has("code")) {
    return formatInlineCode(text);
  }

  let result = text;

  if (markSet.has("italic")) {
    result = wrapInlineMark(result, "*");
  }

  if (markSet.has("bold")) {
    result = wrapInlineMark(result, "**");
  }

  return result;
}

function renderSlateInline(
  node: SlateNode,
  resolveImage: ImageUrlResolver,
): string {
  if (node.object === "text" || (typeof node.text === "string" && !node.type)) {
    if (node.leaves !== undefined) {
      return node.leaves
        .map((leaf) => applySlateMarks(leaf.text ?? "", leaf.marks))
        .join("");
    }

    return applySlateMarks(node.text ?? "", node.marks);
  }

  if (node.leaves !== undefined) {
    return node.leaves
      .map((leaf) => applySlateMarks(leaf.text ?? "", leaf.marks))
      .join("");
  }

  const children = (node.nodes ?? [])
    .map((child) => renderSlateInline(child, resolveImage))
    .join("");

  switch (node.type) {
    case "link": {
      const href =
        typeof node.data?.href === "string" ? node.data.href.trim() : "";

      if (!href) {
        return children;
      }

      const label = children.trim() || href;

      return `[${label}](${formatMarkdownDestination(href)})`;
    }

    case "image": {
      const rawSrc =
        typeof node.data?.src === "string" ? node.data.src.trim() : "";

      if (!rawSrc) {
        return "";
      }

      const resolved = resolveImage(rawSrc);

      if (!resolved) {
        return "";
      }

      const alt =
        typeof node.data?.alt === "string" ? node.data.alt : children.trim();

      return formatMarkdownImage(resolved, alt);
    }

    case "emoji": {
      if (children) {
        return children;
      }

      return typeof node.data?.emoji === "string" ? node.data.emoji : "";
    }

    default:
      return children;
  }
}

function renderSlatePlainText(node: SlateNode): string {
  if (typeof node.text === "string") {
    return node.text;
  }

  if (node.leaves !== undefined) {
    return node.leaves.map((leaf) => leaf.text ?? "").join("");
  }

  return (node.nodes ?? []).map(renderSlatePlainText).join("");
}

function renderSlateListItem(
  node: SlateNode,
  resolveImage: ImageUrlResolver,
  depth: number,
): string {
  const childNodes = node.nodes ?? [];
  const hasBlockChildren = childNodes.some(
    (child) =>
      child.object === "block" &&
      (child.type === "paragraph" ||
        child.type === "bulleted-list" ||
        child.type === "unordered-list" ||
        child.type === "numbered-list"),
  );

  if (!hasBlockChildren) {
    return childNodes
      .map((child) => renderSlateInline(child, resolveImage))
      .join("")
      .trim();
  }

  const parts: Array<string> = [];

  for (const child of childNodes) {
    if (
      child.type === "bulleted-list" ||
      child.type === "unordered-list" ||
      child.type === "numbered-list"
    ) {
      const nested = renderSlateBlock(child, resolveImage, depth + 1);

      if (nested) {
        parts.push(nested);
      }
    } else {
      const line = renderSlateInline(child, resolveImage).trim();

      if (line) {
        parts.push(line);
      }
    }
  }

  return parts.join("\n");
}

function renderSlateBlock(
  node: SlateNode,
  resolveImage: ImageUrlResolver,
  depth = 0,
): string {
  const childNodes = node.nodes ?? [];

  switch (node.type) {
    case "heading-one":
    case "heading-two":
    case "heading-2": {
      const text = childNodes
        .map((child) => renderSlateInline(child, resolveImage))
        .join("")
        .trim();

      return text ? `## ${text}` : "";
    }

    case "heading-three":
    case "heading-3": {
      const text = childNodes
        .map((child) => renderSlateInline(child, resolveImage))
        .join("")
        .trim();

      return text ? `### ${text}` : "";
    }

    case "paragraph": {
      const text = childNodes
        .map((child) => renderSlateInline(child, resolveImage))
        .join("")
        .trim();

      return text;
    }

    case "block-quote":
    case "hint": {
      const inner = childNodes
        .map((child) =>
          child.object === "block"
            ? renderSlateBlock(child, resolveImage, depth)
            : renderSlateInline(child, resolveImage),
        )
        .filter((part) => part.trim().length > 0)
        .join("\n\n");

      return inner ? formatBlockquote(inner) : "";
    }

    case "bulleted-list":
    case "unordered-list": {
      const indent = "  ".repeat(depth);
      const lines: Array<string> = [];

      for (const item of childNodes) {
        const text = renderSlateListItem(item, resolveImage, depth);

        if (text) {
          lines.push(`${indent}- ${text}`);
        }
      }

      return lines.join("\n");
    }

    case "numbered-list": {
      const indent = "  ".repeat(depth);
      const lines: Array<string> = [];
      let index = 1;

      for (const item of childNodes) {
        const text = renderSlateListItem(item, resolveImage, depth);

        if (text) {
          lines.push(`${indent}${index}. ${text}`);
          index++;
        }
      }

      return lines.join("\n");
    }

    case "code": {
      const codeLines = childNodes.map(renderSlatePlainText).join("\n");
      const lang =
        typeof node.data?.language === "string"
          ? node.data.language
          : undefined;

      return formatCodeBlock(codeLines, lang);
    }

    case "image": {
      const rawSrc =
        typeof node.data?.src === "string" ? node.data.src.trim() : "";

      if (!rawSrc) {
        return "";
      }

      const resolved = resolveImage(rawSrc);

      if (!resolved) {
        return "";
      }

      const alt =
        typeof node.data?.alt === "string"
          ? node.data.alt
          : renderSlatePlainText(node).trim();

      return formatMarkdownImage(resolved, alt);
    }

    case "iframe": {
      const rawUrl =
        typeof node.data?.src === "string"
          ? node.data.src.trim()
          : typeof node.data?.url === "string"
            ? node.data.url.trim()
            : "";

      return rawUrl ? `[${rawUrl}](${formatMarkdownDestination(rawUrl)})` : "";
    }

    case "table": {
      const rows: Array<Array<string>> = [];

      for (const rowNode of childNodes) {
        if (rowNode.type !== "table-row") {
          continue;
        }

        const cells = (rowNode.nodes ?? []).map((cell) =>
          (cell.nodes ?? [])
            .map((child) => renderSlateInline(child, resolveImage))
            .join("")
            .trim(),
        );
        rows.push(cells);
      }

      return formatGfmTable(rows);
    }

    default: {
      if (childNodes.length === 0) {
        return renderSlateInline(node, resolveImage).trim();
      }

      const hasNestedBlocks = childNodes.some(
        (child) => child.object === "block",
      );

      if (hasNestedBlocks) {
        return childNodes
          .map((child) => renderSlateBlock(child, resolveImage, depth))
          .filter(Boolean)
          .join("\n\n");
      }

      return childNodes
        .map((child) => renderSlateInline(child, resolveImage))
        .join("")
        .trim();
    }
  }
}

/**
 * Converts a legacy Slate v1 JSON story `content` object into clean Markdown.
 */
export function slateToMarkdown(
  content: unknown,
  resolveImage: ImageUrlResolver = (url) => url,
): string {
  if (!content || typeof content !== "object") {
    return "";
  }

  const record = content as {
    readonly document?: { readonly nodes?: ReadonlyArray<SlateNode> };
    readonly nodes?: ReadonlyArray<SlateNode>;
  };

  const nodes: ReadonlyArray<SlateNode> =
    record.document?.nodes ?? record.nodes ?? [];

  const blocks = nodes
    .values()
    .map((node) => renderSlateBlock(node, resolveImage, 0))
    .filter((block) => block.trim().length > 0)
    .toArray();

  return normalizeMarkdownOutput(blocks.join("\n\n"));
}

// ---------------------------------------------------------------------------
// TipTap v2 HTML -> Markdown
// ---------------------------------------------------------------------------

interface HtmlTextNode {
  readonly kind: "text";
  readonly value: string;
}

interface HtmlElementNode {
  readonly kind: "element";
  readonly tag: string;
  readonly attrs: ReadonlyMap<string, string>;
  readonly children: Array<HtmlNode>;
}

type HtmlNode = HtmlTextNode | HtmlElementNode;

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const NAMED_ENTITIES = new Map<string, string>([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
  ["ndash", "–"],
  ["mdash", "—"],
  ["hellip", "…"],
  ["lsquo", "‘"],
  ["rsquo", "’"],
  ["ldquo", "“"],
  ["rdquo", "”"],
  ["copy", "©"],
  ["reg", "®"],
  ["trade", "™"],
]);

export function decodeHtmlEntities(text: string): string {
  return text.replaceAll(
    /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);/g,
    (full, entity: string) => {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        const codePoint = Number.parseInt(entity.slice(2), 16);

        return Number.isFinite(codePoint) &&
          codePoint > 0 &&
          codePoint <= 0x10_ff_ff
          ? String.fromCodePoint(codePoint)
          : full;
      }

      if (entity.startsWith("#")) {
        const codePoint = Number.parseInt(entity.slice(1), 10);

        return Number.isFinite(codePoint) &&
          codePoint > 0 &&
          codePoint <= 0x10_ff_ff
          ? String.fromCodePoint(codePoint)
          : full;
      }

      return (
        NAMED_ENTITIES.get(entity) ??
        NAMED_ENTITIES.get(entity.toLowerCase()) ??
        full
      );
    },
  );
}

function parseAttributes(raw: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const attrRegex =
    /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

  for (const match of raw.matchAll(attrRegex)) {
    const name = (match[1] ?? "").toLowerCase();
    const rawValue = match[2] ?? match[3] ?? match[4] ?? "";

    if (name) {
      attrs.set(name, decodeHtmlEntities(rawValue));
    }
  }

  return attrs;
}

function parseHtml(html: string): Array<HtmlNode> {
  const root: HtmlElementNode = {
    kind: "element",
    tag: "root",
    attrs: new Map(),
    children: [],
  };
  const stack: Array<HtmlElementNode> = [root];
  let i = 0;

  const pushText = (raw: string) => {
    if (!raw) {
      return;
    }

    const parent = stack.at(-1);

    if (parent) {
      parent.children.push({
        kind: "text",
        value: decodeHtmlEntities(raw),
      });
    }
  };

  while (i < html.length) {
    const lt = html.indexOf("<", i);

    if (lt === -1) {
      pushText(html.slice(i));
      break;
    }

    if (lt > i) {
      pushText(html.slice(i, lt));
    }

    // HTML comment
    if (html.startsWith("<!--", lt)) {
      const commentEnd = html.indexOf("-->", lt + 4);
      i = commentEnd === -1 ? html.length : commentEnd + 3;
      continue;
    }

    // Find closing `>` respecting quoted attribute values
    let gt = -1;
    let quote: '"' | "'" | null = null;

    for (let j = lt + 1; j < html.length; j++) {
      const ch = html[j];

      if (quote) {
        if (ch === quote) {
          quote = null;
        }
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        gt = j;
        break;
      }
    }

    if (gt === -1) {
      pushText(html.slice(lt));
      break;
    }

    const token = html.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (!token || token.startsWith("!")) {
      continue;
    }

    // Closing tag
    if (token.startsWith("/")) {
      const closingTag = token.slice(1).trim().toLowerCase();

      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s]?.tag === closingTag) {
          stack.length = s;
          break;
        }
      }

      continue;
    }

    const selfClosing = token.endsWith("/");
    const inner = selfClosing ? token.slice(0, -1).trim() : token;
    const tagMatch = /^([a-zA-Z][a-zA-Z0-9-]*)(?:\s+([\s\S]*))?$/.exec(inner);

    if (!tagMatch) {
      pushText(`<${token}>`);
      continue;
    }

    const tag = (tagMatch[1] ?? "").toLowerCase();
    const attrStr = tagMatch[2] ?? "";
    const node: HtmlElementNode = {
      kind: "element",
      tag,
      attrs: attrStr ? parseAttributes(attrStr) : new Map(),
      children: [],
    };

    const parent = stack.at(-1);

    if (parent) {
      parent.children.push(node);
    }

    if (!selfClosing && !VOID_HTML_TAGS.has(tag)) {
      stack.push(node);
    }
  }

  return root.children;
}

function getRawText(nodes: ReadonlyArray<HtmlNode>): string {
  return nodes
    .map((node) =>
      node.kind === "text" ? node.value : getRawText(node.children),
    )
    .join("");
}

function renderHtmlChildrenInline(
  nodes: ReadonlyArray<HtmlNode>,
  resolveImage: ImageUrlResolver,
): string {
  return nodes.map((node) => renderHtmlInline(node, resolveImage)).join("");
}

function renderHtmlInline(
  node: HtmlNode,
  resolveImage: ImageUrlResolver,
): string {
  if (node.kind === "text") {
    return node.value;
  }

  switch (node.tag) {
    case "br":
      return "  \n";

    case "strong":
    case "b":
      return wrapInlineMark(
        renderHtmlChildrenInline(node.children, resolveImage),
        "**",
      );

    case "em":
    case "i":
      return wrapInlineMark(
        renderHtmlChildrenInline(node.children, resolveImage),
        "*",
      );

    case "s":
    case "del":
    case "strike":
      return wrapInlineMark(
        renderHtmlChildrenInline(node.children, resolveImage),
        "~~",
      );

    case "code":
      return formatInlineCode(getRawText(node.children));

    case "u":
    case "span":
      return renderHtmlChildrenInline(node.children, resolveImage);

    case "a": {
      const href = node.attrs.get("href")?.trim() ?? "";
      const inner = renderHtmlChildrenInline(node.children, resolveImage);

      if (!href) {
        return inner;
      }

      const label = inner.trim() || href;

      return `[${label}](${formatMarkdownDestination(href)})`;
    }

    case "button": {
      const inner = renderHtmlChildrenInline(
        node.children,
        resolveImage,
      ).trim();
      const href = (
        node.attrs.get("href") ?? node.attrs.get("data-href")
      )?.trim();

      if (!inner) {
        return "";
      }

      return href ? `[${inner}](${formatMarkdownDestination(href)})` : inner;
    }

    case "img": {
      const rawSrc = node.attrs.get("src")?.trim() ?? "";

      if (!rawSrc) {
        return "";
      }

      const resolved = resolveImage(rawSrc);

      if (!resolved) {
        return "";
      }

      return formatMarkdownImage(
        resolved,
        node.attrs.get("alt"),
        node.attrs.get("title"),
      );
    }

    default:
      return renderHtmlChildrenInline(node.children, resolveImage);
  }
}

function renderHtmlListItem(
  node: HtmlElementNode,
  resolveImage: ImageUrlResolver,
  depth: number,
): string {
  const parts: Array<string> = [];

  for (const child of node.children) {
    if (
      child.kind === "element" &&
      (child.tag === "ul" || child.tag === "ol")
    ) {
      const nested = renderHtmlBlock(child, resolveImage, depth + 1);

      if (nested) {
        parts.push(nested);
      }
    } else if (child.kind === "element" && child.tag === "p") {
      const text = renderHtmlChildrenInline(
        child.children,
        resolveImage,
      ).trim();

      if (text) {
        parts.push(text);
      }
    } else {
      const text = renderHtmlInline(child, resolveImage).trim();

      if (text) {
        parts.push(text);
      }
    }
  }

  return parts.join("\n");
}

function renderHtmlBlock(
  node: HtmlNode,
  resolveImage: ImageUrlResolver,
  depth = 0,
): string {
  if (node.kind === "text") {
    return node.value.trim();
  }

  switch (node.tag) {
    case "h1":
    case "h2": {
      const text = renderHtmlChildrenInline(node.children, resolveImage).trim();

      return text ? `## ${text}` : "";
    }

    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      const text = renderHtmlChildrenInline(node.children, resolveImage).trim();

      return text ? `### ${text}` : "";
    }

    case "p": {
      const text = renderHtmlChildrenInline(node.children, resolveImage).trim();

      return text;
    }

    case "hr":
      return "---";

    case "blockquote": {
      const inner = renderHtmlBlocks(node.children, resolveImage, depth);

      return inner ? formatBlockquote(inner) : "";
    }

    case "pre": {
      const codeChild = node.children.find(
        (child): child is HtmlElementNode =>
          child.kind === "element" && child.tag === "code",
      );
      const codeText = codeChild
        ? getRawText(codeChild.children)
        : getRawText(node.children);
      const classAttr =
        codeChild?.attrs.get("class") ?? node.attrs.get("class") ?? "";
      const langMatch = /language-([a-zA-Z0-9_+-]+)/.exec(classAttr);

      return formatCodeBlock(codeText, langMatch?.[1]);
    }

    case "ul": {
      const indent = "  ".repeat(depth);
      const lines: Array<string> = [];

      for (const child of node.children) {
        if (child.kind === "element" && child.tag === "li") {
          const text = renderHtmlListItem(child, resolveImage, depth);

          if (text) {
            lines.push(`${indent}- ${text}`);
          }
        }
      }

      return lines.join("\n");
    }

    case "ol": {
      const indent = "  ".repeat(depth);
      const lines: Array<string> = [];
      let index = Number.parseInt(node.attrs.get("start") ?? "1", 10);

      if (!Number.isFinite(index)) {
        index = 1;
      }

      for (const child of node.children) {
        if (child.kind === "element" && child.tag === "li") {
          const text = renderHtmlListItem(child, resolveImage, depth);

          if (text) {
            lines.push(`${indent}${index}. ${text}`);
            index++;
          }
        }
      }

      return lines.join("\n");
    }

    case "div": {
      // Legacy TipTap Twitter / embed extension:
      // `<div data-twitter="" data-twitter-id="..." url="https://x.com/..."></div>`
      const embedUrl = (
        node.attrs.get("url") ??
        node.attrs.get("data-embed") ??
        node.attrs.get("data-src")
      )?.trim();

      if (
        embedUrl &&
        (node.attrs.has("data-twitter") || node.attrs.has("data-embed"))
      ) {
        return `[${embedUrl}](${formatMarkdownDestination(embedUrl)})`;
      }

      // Legacy Twitter embed with only data-twitter-id
      const twitterId = node.attrs.get("data-twitter-id")?.trim();

      if (node.attrs.has("data-twitter") && twitterId) {
        const tweetUrl = `https://x.com/i/status/${twitterId}`;

        return `[${tweetUrl}](${tweetUrl})`;
      }

      return renderHtmlBlocks(node.children, resolveImage, depth);
    }

    case "figure": {
      const parts: Array<string> = [];

      for (const child of node.children) {
        if (child.kind === "element" && child.tag === "figcaption") {
          const caption = renderHtmlChildrenInline(
            child.children,
            resolveImage,
          ).trim();

          if (caption) {
            parts.push(`*${caption}*`);
          }
        } else {
          const rendered = renderHtmlBlock(child, resolveImage, depth);

          if (rendered) {
            parts.push(rendered);
          }
        }
      }

      return parts.join("\n\n");
    }

    case "table": {
      const rows: Array<Array<string>> = [];
      const collectRows = (nodes: ReadonlyArray<HtmlNode>) => {
        for (const child of nodes) {
          if (child.kind !== "element") {
            continue;
          }

          if (child.tag === "tr") {
            const cells = child.children
              .filter(
                (cell): cell is HtmlElementNode =>
                  cell.kind === "element" &&
                  (cell.tag === "td" || cell.tag === "th"),
              )
              .map((cell) =>
                renderHtmlChildrenInline(cell.children, resolveImage).trim(),
              );
            rows.push(cells);
          } else if (
            child.tag === "thead" ||
            child.tag === "tbody" ||
            child.tag === "tfoot"
          ) {
            collectRows(child.children);
          }
        }
      };

      collectRows(node.children);

      return formatGfmTable(rows);
    }

    case "img":
      return renderHtmlInline(node, resolveImage);

    default:
      return renderHtmlInline(node, resolveImage).trim();
  }
}

const BLOCK_HTML_TAGS = new Set([
  "blockquote",
  "div",
  "figure",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "ol",
  "p",
  "pre",
  "table",
  "ul",
]);

function renderHtmlBlocks(
  nodes: ReadonlyArray<HtmlNode>,
  resolveImage: ImageUrlResolver,
  depth = 0,
): string {
  const blocks: Array<string> = [];
  let inlineBuffer: Array<HtmlNode> = [];

  const flushInline = () => {
    if (inlineBuffer.length === 0) {
      return;
    }

    const text = renderHtmlChildrenInline(inlineBuffer, resolveImage).trim();
    inlineBuffer = [];

    if (text) {
      blocks.push(text);
    }
  };

  for (const node of nodes) {
    if (node.kind === "element" && BLOCK_HTML_TAGS.has(node.tag)) {
      flushInline();
      const rendered = renderHtmlBlock(node, resolveImage, depth);

      if (rendered.trim()) {
        blocks.push(rendered);
      }
    } else {
      inlineBuffer.push(node);
    }
  }

  flushInline();

  return blocks.join("\n\n");
}

/**
 * Converts a legacy TipTap v2 HTML story `content` string into clean Markdown.
 */
export function htmlToMarkdown(
  html: string,
  resolveImage: ImageUrlResolver = (url) => url,
): string {
  if (!html || !html.trim()) {
    return "";
  }

  const ast = parseHtml(html);

  return normalizeMarkdownOutput(renderHtmlBlocks(ast, resolveImage, 0));
}

// ---------------------------------------------------------------------------
// Backup Markdown, Frontmatter, Slug & Excerpt Helpers
// ---------------------------------------------------------------------------

function quoteYamlString(value: string): string {
  return JSON.stringify(value);
}

export interface BackupStoryFrontmatter {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly coverImageFile?: string | null;
  readonly metaTitle?: string | null;
  readonly metaDescription?: string | null;
  readonly canonicalUri?: string | null;
}

/**
 * Renders a self-contained Markdown file with YAML frontmatter for the user's
 * downloadable `.zip` backup, rewriting `sigle-legacy-image://` tokens to
 * relative `../images/<file>` paths.
 */
export function renderBackupMarkdown(
  frontmatter: BackupStoryFrontmatter,
  markdown: string,
): string {
  const lines: Array<string> = [
    "---",
    `title: ${quoteYamlString(frontmatter.title)}`,
    `publishedAt: ${quoteYamlString(frontmatter.createdAt)}`,
    `updatedAt: ${quoteYamlString(frontmatter.updatedAt)}`,
  ];

  if (frontmatter.coverImageFile) {
    lines.push(
      `coverImage: ${quoteYamlString(`../images/${frontmatter.coverImageFile}`)}`,
    );
  }

  if (frontmatter.metaTitle) {
    lines.push(`metaTitle: ${quoteYamlString(frontmatter.metaTitle)}`);
  }

  if (frontmatter.metaDescription) {
    lines.push(
      `metaDescription: ${quoteYamlString(frontmatter.metaDescription)}`,
    );
  }

  if (frontmatter.canonicalUri) {
    lines.push(`canonicalUrl: ${quoteYamlString(frontmatter.canonicalUri)}`);
  }

  lines.push(`legacyId: ${quoteYamlString(frontmatter.id)}`, "---");

  const bodyWithLocalImages = markdown.replaceAll(
    LEGACY_IMAGE_SCHEME,
    "../images/",
  );

  return `${lines.join("\n")}\n\n${bodyWithLocalImages}\n`;
}

export function slugifyFilename(title: string, fallbackId: string): string {
  const ascii = title
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 64);

  return ascii || fallbackId;
}

export function extractExcerpt(markdown: string, maxLength = 240): string {
  const plain = markdown
    .replaceAll(/```[\s\S]*?```/g, " ")
    .replaceAll(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replaceAll(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replaceAll(/^#{1,6}\s+/gm, "")
    .replaceAll(/^>\s?/gm, "")
    .replaceAll(/[*_~`]/g, "")
    .replaceAll(/\s+/g, " ")
    .trim();

  if (plain.length <= maxLength) {
    return plain;
  }

  const cut = plain.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(" ");

  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}
