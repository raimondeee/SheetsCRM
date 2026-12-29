/**
 * Decode common HTML entities to characters.
 * Ampersand entities are expanded first so double-encoded values like
 * `&amp;nbsp;` become a real non-breaking space instead of surviving as text.
 */
export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;/gi, "\u00a0")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (match, code: string) => {
      const n = Number(code);
      if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) return match;
      try {
        return String.fromCodePoint(n);
      } catch {
        return match;
      }
    })
    .replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => {
      const n = Number.parseInt(hex, 16);
      if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) return match;
      try {
        return String.fromCodePoint(n);
      } catch {
        return match;
      }
    });
}

/** Convert Mixmax / draft HTML to plain text for MIME text/plain and clipboard export. */
export function stripHtmlToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/h[1-6]>/gi, "\n\n")
      .replace(/<\/p>/gi, "\n\n")
      // Draft spacing is CSS margin between blocks; treat block ends as paragraph breaks.
      .replace(/<\/div>/gi, "\n\n")
      .replace(/<li[^>]*>/gi, "• ")
      .replace(/<\/li>/gi, "\n")
      .replace(/<\/(ul|ol)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function plainTextToHtml(text: string): string {
  // contentEditable often serializes spaces as `&nbsp;` with no tags; decode first
  // so escapeHtml does not turn them into visible `&amp;nbsp;`.
  return escapeHtml(decodeHtmlEntities(text)).replace(/\n/g, "<br>");
}

export function isRichTextEmpty(html: string): boolean {
  return stripHtmlToText(html).trim().length === 0;
}

/**
 * A real element. `<name@domain>` and `<https://…>` show up in plain-text
 * quotes and must not flip a message over to HTML rendering.
 */
const HTML_TAG =
  /<\/?[a-z][a-z0-9]*\b(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?\s*\/?>/i;

export function looksLikeHtml(text: string): boolean {
  const trimmed = text.trim();
  if (HTML_TAG.test(trimmed)) return true;
  // Entity-only fragments from contentEditable (`text.&nbsp;` with no tags).
  return /&(?:[a-z]+|#\d+|#x[0-9a-f]+);/i.test(trimmed);
}

const EMPTY_BLOCK =
  /<(p|div)(\s[^>]*)?>(?:\s|&nbsp;|\u00a0|<br\s*\/?>)*<\/\1>/gi;

function blockInnerIsEmpty(inner: string): boolean {
  const text = inner
    .replace(/<br\s*\/?>/gi, "")
    .replace(/&nbsp;|\u00a0/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, "")
    .trim();
  return text.length === 0;
}

function normalizeDraftBlock(
  _match: string,
  open: string,
  tag: string,
  attrs: string,
  inner: string,
  close: string
): string {
  const trimmed = inner.replace(/(<br\s*\/?>\s*)+$/gi, "");
  if (blockInnerIsEmpty(trimmed)) return "";
  return `${open}${trimmed}${close}`;
}

/** Mixmax and paste often insert empty block spacers; block margins already separate paragraphs. */
export function compactDraftBlockSpacing(html: string): string {
  let result = html.trim();
  if (!result) return "";

  const blockPattern = /(<(p|div)(\s[^>]*)?>)([\s\S]*?)(<\/\2>)/gi;

  let prev = "";
  while (result !== prev) {
    prev = result;
    result = result
      .replace(blockPattern, normalizeDraftBlock)
      .replace(EMPTY_BLOCK, "");
  }

  return result;
}

type StyleCleanMode = "background" | "background-and-margins";

const MARGIN_STYLE_PROPS =
  /(?:^|;\s*)margin(?:-top|-bottom|-left|-right)?\s*:[^;]*/gi;

const PAGE_BACKGROUND_VALUE =
  /^(?:transparent|white|#fff(?:fff)?|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\)|rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*(?:1|1\.0+)\s*\))$/i;

/** Drop Docs/Gmail page chrome, but keep highlight colors. */
function stripPageBackgroundStyles(styles: string): string {
  return styles
    .replace(
      /(?:^|;\s*)background(?:-color)?\s*:\s*([^;]+)/gi,
      (match, value: string) => (PAGE_BACKGROUND_VALUE.test(value.trim()) ? "" : match)
    )
    .replace(/(?:^|;\s*)background-image\s*:[^;]*/gi, "")
    .replace(/(?:^|;\s*)background-(?:repeat|position|size|attachment|clip|origin)\s*:[^;]*/gi, "");
}

function cleanInlineStyleAttribute(styles: string, mode: StyleCleanMode): string {
  let cleaned = stripPageBackgroundStyles(styles);
  if (mode === "background-and-margins") {
    cleaned = cleaned.replace(MARGIN_STYLE_PROPS, "");
  }
  return cleaned.replace(/^[\s;]+|[\s;]+$/g, "").replace(/;\s*;/g, ";");
}

type HtmlNode =
  | { type: "text"; value: string }
  | { type: "element"; tag: string; attrs: string; children: HtmlNode[] };

const VOID_TAGS = new Set([
  "br",
  "img",
  "hr",
  "wbr",
  "col",
  "source",
  "meta",
  "link",
  "input",
]);

const PARAGRAPH_TAGS = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6"]);
const LIST_TAGS = new Set(["ul", "ol"]);
const PRESERVED_BLOCKS = new Set(["blockquote", "table", "thead", "tbody", "tr", "pre"]);

const DOCS_CHROME_STYLE_PROPS =
  /(?:^|;\s*)(?:margin(?:-top|-right|-bottom|-left)?|padding(?:-top|-right|-bottom|-left|-inline-start|-inline-end)?|font-family|font-variant(?:-[a-z]+)?|vertical-align|white-space|text-decoration-skip(?:-ink)?|-webkit-text-decoration-skip)\s*:[^;]*/gi;

function parseHtmlFragment(html: string): HtmlNode[] {
  const root: HtmlNode[] = [];
  const stack: { tag: string; children: HtmlNode[] }[] = [{ tag: "", children: root }];
  const tokenRe = /<!--[\s\S]*?-->|<\/?[a-zA-Z][\w:-]*\b[^>]*>|[^<]+/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(html))) {
    const token = match[0];
    if (token.startsWith("<!--")) continue;
    if (token[0] !== "<") {
      stack[stack.length - 1].children.push({ type: "text", value: token });
      continue;
    }

    const named = /^<(\/)?([a-zA-Z][\w:-]*)\b([^>]*)>$/.exec(token);
    if (!named) continue;
    const closing = Boolean(named[1]);
    const tag = named[2].toLowerCase();
    const attrs = named[3] ?? "";
    const selfClosing = /\/\s*$/.test(attrs) || VOID_TAGS.has(tag);

    if (closing) {
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const node: HtmlNode = { type: "element", tag, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push({ tag, children: node.children });
  }

  return root;
}

function styleFromAttrs(attrs: string): string {
  const match = attrs.match(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/i);
  return match?.[2] ?? match?.[3] ?? "";
}

function classFromAttrs(attrs: string): string {
  const match = attrs.match(/\sclass\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
  return match?.[2] ?? match?.[3] ?? match?.[4] ?? "";
}

function isDocsDefaultFontSize(value: string): boolean {
  return /^(?:11(?:\.0+)?pt|14(?:\.666)?px)$/i.test(value.trim());
}

function isDocsDefaultLineHeight(value: string): boolean {
  return /^1\.38$/.test(value.trim());
}

function isDefaultBlack(value: string): boolean {
  return /^(?:#000(?:000)?|black|rgb\(\s*0\s*,\s*0\s*,\s*0\s*\))$/i.test(value.trim());
}

function cleanCanonicalStyle(styles: string, tag: string): string {
  let cleaned = stripPageBackgroundStyles(styles).replace(DOCS_CHROME_STYLE_PROPS, "");
  cleaned = cleaned.replace(/(?:^|;\s*)font-size\s*:\s*([^;]+)/gi, (match, value: string) =>
    isDocsDefaultFontSize(value) ? "" : match
  );
  cleaned = cleaned.replace(/(?:^|;\s*)line-height\s*:\s*([^;]+)/gi, (match, value: string) =>
    isDocsDefaultLineHeight(value) ? "" : match
  );
  cleaned = cleaned.replace(/(?:^|;\s*)color\s*:\s*([^;]+)/gi, (match, value: string) =>
    isDefaultBlack(value) ? "" : match
  );
  if (tag === "blockquote") {
    // Quote indent is structural; the display CSS also draws the rule.
    cleaned = cleaned.replace(MARGIN_STYLE_PROPS, "");
  }
  return cleaned.replace(/^[\s;]+|[\s;]+$/g, "").replace(/;\s*;/g, ";");
}

function cleanCanonicalAttrs(tag: string, attrs: string): string {
  let next = attrs
    .replace(/\s(?:dir|role|aria-level|id|data-[\w-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\sbgcolor\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (match, raw: string) => {
      const value = raw.replace(/^['"]|['"]$/g, "");
      return PAGE_BACKGROUND_VALUE.test(value.trim()) ? "" : match;
    });

  const styles = styleFromAttrs(next);
  if (styles || /\sstyle\s*=/i.test(next)) {
    const cleaned = cleanCanonicalStyle(styles, tag);
    next = next.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/i, "");
    if (cleaned) next += ` style="${cleaned}"`;
  }

  if (LIST_TAGS.has(tag)) {
    const existing = styleFromAttrs(next);
    const listStyle = [existing, "margin:0", "padding-left:1.5em"].filter(Boolean).join(";");
    next = next.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/i, "");
    next += ` style="${listStyle}"`;
    next = next.replace(/\sstart\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  }

  return next.replace(/\s+/g, " ").replace(/\s+$/g, "");
}

function visibleText(nodes: HtmlNode[]): string {
  return nodes
    .map((node) => (node.type === "text" ? node.value : visibleText(node.children)))
    .join("")
    .replace(/\u00a0/g, " ")
    .trim();
}

function isBlankNodes(nodes: HtmlNode[]): boolean {
  return visibleText(nodes).length === 0;
}

function isQuoteElement(node: HtmlNode): boolean {
  if (node.type !== "element") return false;
  if (node.tag === "blockquote") return true;
  const cls = classFromAttrs(node.attrs);
  return /\b(?:gmail_quote|gmail_attr)\b/i.test(cls);
}

function isSignatureHtml(html: string): boolean {
  return /color\s*:\s*rgb\(\s*136\s*,\s*136\s*,\s*136\s*\)/i.test(html);
}

function hasBlockChild(nodes: HtmlNode[]): boolean {
  return nodes.some(
    (node) =>
      node.type === "element" &&
      (PARAGRAPH_TAGS.has(node.tag) ||
        LIST_TAGS.has(node.tag) ||
        PRESERVED_BLOCKS.has(node.tag) ||
        isQuoteElement(node))
  );
}

function collapseBreaks(html: string): string {
  return html.replace(/(?:<br\s*\/?>\s*){3,}/gi, "<br><br>");
}

function trimEdgeBreaks(html: string): string {
  return html
    .replace(/^(?:\s*<br\s*\/?>)+/i, "")
    .replace(/(?:<br\s*\/?>\s*)+$/i, "");
}

function renderInline(nodes: HtmlNode[]): string {
  return collapseBreaks(
    nodes
      .map((node) => {
        if (node.type === "text") return node.value;
        if (node.tag === "br") return "<br>";
        if (PARAGRAPH_TAGS.has(node.tag) || LIST_TAGS.has(node.tag)) {
          return renderInline(node.children);
        }
        const attrs = cleanCanonicalAttrs(node.tag, node.attrs);
        if (VOID_TAGS.has(node.tag)) return `<${node.tag}${attrs}>`;
        const inner = renderInline(node.children);
        if (node.tag === "span" && !attrs.trim() && !isBlankNodes(node.children)) return inner;
        if (node.tag === "span" && !attrs.trim() && !inner) return "";
        return `<${node.tag}${attrs}>${inner}</${node.tag}>`;
      })
      .join("")
  );
}

function lineHeightFromAttrs(attrs: string): string {
  const match = styleFromAttrs(attrs).match(/(?:^|;)\s*line-height\s*:\s*([^;]+)/i);
  const value = match?.[1]?.trim() ?? "";
  if (!value || isDocsDefaultLineHeight(value) || /^normal$/i.test(value)) return "";
  return value;
}

function renderList(node: Extract<HtmlNode, { type: "element" }>): string {
  const items = node.children.filter(
    (child): child is Extract<HtmlNode, { type: "element" }> =>
      child.type === "element" && child.tag === "li"
  );
  const rendered = items
    .map((item) => {
      const nested = item.children.filter(
        (child) => child.type === "element" && LIST_TAGS.has(child.tag)
      ) as Extract<HtmlNode, { type: "element" }>[];
      const inlineChildren = item.children.filter(
        (child) => !(child.type === "element" && LIST_TAGS.has(child.tag))
      );
      const body = renderInline(inlineChildren);
      const nestedHtml = nested.map((list) => renderList(list)).join("");
      return `<li>${body}${nestedHtml}</li>`;
    })
    .join("");
  return `<${node.tag}${cleanCanonicalAttrs(node.tag, node.attrs)}>${rendered}</${node.tag}>`;
}

type FlowPart = { html: string; tight: boolean };

function pushParagraph(parts: FlowPart[], html: string, tight = false) {
  const cleaned = trimEdgeBreaks(collapseBreaks(html));
  if (!cleaned) {
    if (parts.length > 0) parts.push({ html: "", tight: false });
    return;
  }
  parts.push({ html: cleaned, tight });
}

function renderFlow(nodes: HtmlNode[]): string {
  const parts: FlowPart[] = [];
  let inline = "";

  const flushInline = () => {
    if (!inline) return;
    const chunks = trimEdgeBreaks(collapseBreaks(inline)).split(/(?:<br>){2,}/i);
    inline = "";
    for (const chunk of chunks) pushParagraph(parts, chunk);
  };

  for (const node of nodes) {
    if (node.type === "text") {
      inline += node.value;
      continue;
    }
    if (node.tag === "br") {
      inline += "<br>";
      continue;
    }
    if (isQuoteElement(node) || PRESERVED_BLOCKS.has(node.tag)) {
      flushInline();
      const attrs = cleanCanonicalAttrs(node.tag, node.attrs);
      const inner =
        node.tag === "blockquote" || /\bgmail_quote\b/i.test(classFromAttrs(node.attrs))
          ? renderFlow(node.children)
          : renderInline(node.children);
      pushParagraph(parts, `<${node.tag}${attrs}>${inner}</${node.tag}>`);
      continue;
    }
    if (LIST_TAGS.has(node.tag)) {
      flushInline();
      const prev = parts[parts.length - 1];
      const rendered = renderList(node);
      if (prev && prev.html.startsWith(`<${node.tag}`) && prev.html.endsWith(`</${node.tag}>`)) {
        prev.html = prev.html.replace(
          new RegExp(`</${node.tag}>$`, "i"),
          `${rendered.replace(new RegExp(`^<${node.tag}\\b[^>]*>|</${node.tag}>$`, "gi"), "")}</${node.tag}>`
        );
      } else {
        pushParagraph(parts, rendered);
      }
      continue;
    }
    if (PARAGRAPH_TAGS.has(node.tag)) {
      flushInline();
      if (hasBlockChild(node.children)) {
        const nested = renderFlow(node.children);
        if (nested) {
          for (const chunk of nested.split(/(?:<br>){2,}/i)) pushParagraph(parts, chunk);
        } else if (parts.length > 0) {
          parts.push({ html: "", tight: false });
        }
        continue;
      }
      const inner = renderInline(node.children);
      const lineHeight = lineHeightFromAttrs(node.attrs);
      const html = lineHeight && inner ? `<span style="line-height:${lineHeight}">${inner}</span>` : inner;
      pushParagraph(parts, html, isSignatureHtml(html));
      continue;
    }

    inline += renderInline([node]);
  }

  flushInline();

  const kept: FlowPart[] = [];
  for (const part of parts) {
    if (!part.html) {
      if (kept.length > 0 && kept[kept.length - 1].html) kept.push(part);
      continue;
    }
    kept.push(part);
  }
  while (kept.length > 0 && !kept[kept.length - 1].html) kept.pop();

  let html = "";
  for (let i = 0; i < kept.length; i += 1) {
    const part = kept[i];
    if (!part.html) continue;
    if (html) {
      const prev = kept[i - 1];
      const quoteJoin =
        /\bgmail_attr\b/i.test(prev?.html ?? "") ||
        /\bgmail_quote\b/i.test(part.html) ||
        /^<blockquote\b/i.test(part.html);
      const tight = Boolean(prev?.tight && part.tight);
      html += quoteJoin
        ? /\bgmail_quote\b/i.test(part.html) && !/\bgmail_attr\b/i.test(prev?.html ?? "")
          ? "<br>"
          : ""
        : tight
          ? "<br>"
          : "<br><br>";
    }
    html += part.html;
  }
  return html;
}

/**
 * Simple email HTML: one blank line between paragraphs, tight lists, and
 * inline emphasis kept. Drops Docs/Gmail paragraph boxes that pad each line.
 */
function canonicalizeEmailHtml(html: string): string {
  const trimmed = html.trim();
  if (!trimmed) return "";
  return renderFlow(parseHtmlFragment(trimmed)).trim();
}

function stripEditorChromeStyles(html: string, mode: StyleCleanMode = "background"): string {
  return html
    .replace(
      /(<([a-zA-Z][\w:-]*)\b[^>]*?)\sstyle=("([^"]*)"|'([^']*)')/gi,
      (
        _match,
        prefix: string,
        tag: string,
        _quoted: string,
        doubleStyles?: string,
        singleStyles?: string
      ) => {
        let styles = doubleStyles ?? singleStyles ?? "";
        // Spans inside real emphasis often repeat font-weight:400 and would cancel it.
        // Never strip that reset from <b>/<strong>: Google Docs uses it so the clipboard
        // wrapper is not actually bold. Removing it bolds the entire paste.
        if (!/^(b|strong)$/i.test(tag)) {
          styles = styles.replace(/(?:^|;\s*)font-weight\s*:\s*(normal|400)\b[^;]*/gi, "");
        }
        const cleaned = cleanInlineStyleAttribute(styles, mode);
        return cleaned ? `${prefix} style="${cleaned}"` : prefix;
      }
    )
    .replace(/\sbgcolor\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (match, raw: string) => {
      const value = raw.replace(/^['"]|['"]$/g, "");
      return PAGE_BACKGROUND_VALUE.test(value.trim()) ? "" : match;
    });
}

function stripDangerousHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<!doctype\b[^>]*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<\/?(?:html|body|meta|link|iframe|object|embed|form|input|button|textarea|select|base)(?:\s[^>]*)?>/gi,
      ""
    )
    .replace(/\s(on\w+)=("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\shref\s*=\s*(["'])\s*javascript:[^"']*\1/gi, ' href="#"')
    .replace(/\ssrc\s*=\s*(["'])\s*javascript:[^"']*\1/gi, "");
}

/** Force anchors in email HTML to open in a new tab (CRM thread display). */
export function forceLinksOpenInNewTab(html: string): string {
  return html.replace(/<a\b([^>]*)>/gi, (_match, attrs: string) => {
    const cleaned = attrs
      .replace(/\starget\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/\srel\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    return `<a${cleaned} target="_blank" rel="noopener noreferrer">`;
  });
}

function styleHasNormalWeight(styles: string): boolean {
  return /font-weight\s*:\s*(normal|400)\b/i.test(styles);
}

function stylesFromOpenTag(openTag: string): string {
  const match = openTag.match(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/i);
  return match?.[2] ?? match?.[3] ?? "";
}

/** macOS clipboard chrome. It sits after the Docs wrapper and is not a blank line. */
function stripAppleInterchangeBreaks(html: string): string {
  if (!/Apple-interchange-newline/i.test(html)) return html;
  return html.replace(
    /<br\b[^>]*\bclass\s*=\s*(["'])[^"']*Apple-interchange-newline[^"']*\1[^>]*>/gi,
    ""
  );
}

function findMatchingClose(
  html: string,
  tag: string,
  from: number
): { closeStart: number; closeEnd: number } | null {
  const re = new RegExp(`</?${tag}\\b[^>]*>`, "gi");
  re.lastIndex = from;
  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const token = match[0];
    if (/^<\//.test(token)) {
      depth -= 1;
      if (depth === 0) return { closeStart: match.index, closeEnd: match.index + token.length };
    } else if (!/\/\s*>$/.test(token)) {
      depth += 1;
    }
  }
  return null;
}

/**
 * Google Docs wraps the clipboard in `<b style="font-weight:normal">`, sometimes
 * with only `id="docs-internal-guid-…"`. That `<b>` is a container, not emphasis.
 * Real bold inside it is a span with font-weight 700.
 * The wrapper is often followed by `<br class="Apple-interchange-newline">`, so it
 * is not the whole string.
 */
function unwrapTagsWhere(
  html: string,
  tag: string,
  predicate: (openTag: string) => boolean
): string {
  let result = html;
  for (let guard = 0; guard < 40; guard += 1) {
    const openRe = new RegExp(`<${tag}\\b[^>]*>`, "gi");
    let changed = false;
    let match: RegExpExecArray | null;
    while ((match = openRe.exec(result))) {
      const openTag = match[0];
      if (/\/\s*>$/.test(openTag) || !predicate(openTag)) continue;
      const found = findMatchingClose(result, tag, match.index + openTag.length);
      if (!found) continue;
      const inner = result.slice(match.index + openTag.length, found.closeStart);
      result = result.slice(0, match.index) + inner + result.slice(found.closeEnd);
      changed = true;
      break;
    }
    if (!changed) break;
  }
  return result;
}

function isDocsNonBoldWrapper(openTag: string): boolean {
  const styles = stylesFromOpenTag(openTag);
  if (styleHasBold(styles)) return false;
  if (styleHasNormalWeight(styles)) return true;
  return /docs-internal-guid-/i.test(openTag);
}

const DOCS_CONTAINER_CHILD =
  /<(?:p|div|span|ul|ol|li|table|h[1-6]|font|blockquote|em|i|u|a)\b/i;

/**
 * When the guid lives on `<body>` (stripped before this runs), Docs still leaves
 * one bare `<b>` around the fragment. Unwrap that container only.
 * A text-only `<b>word</b>` stays, so intentional bold is kept.
 */
function unwrapSingleTopLevelDocsContainer(html: string): string {
  type TopElement = {
    tag: string;
    openTag: string;
    openStart: number;
    inner: string;
    closeEnd: number;
  };
  const elements: TopElement[] = [];
  let depth = 0;
  let i = 0;
  let meaningfulText = false;

  while (i < html.length) {
    if (html[i] !== "<") {
      if (depth === 0 && html[i].trim()) meaningfulText = true;
      i += 1;
      continue;
    }
    const close = html.indexOf(">", i);
    if (close < 0) break;
    const token = html.slice(i, close + 1);
    const named = /^<(\/?)([a-zA-Z][\w:-]*)\b([^>]*)>$/.exec(token);
    if (!named) {
      i = close + 1;
      continue;
    }
    const isClose = named[1] === "/";
    const tag = named[2];
    const selfClosing = /\/\s*$/.test(named[3] ?? "") || /\/\s*>$/.test(token);
    const voidEl = /^(br|img|hr|meta|link|input|wbr|col|source)$/i.test(tag);

    if (!isClose && !selfClosing && !voidEl && depth === 0) {
      const found = findMatchingClose(html, tag, close + 1);
      if (found) {
        elements.push({
          tag,
          openTag: token,
          openStart: i,
          inner: html.slice(close + 1, found.closeStart),
          closeEnd: found.closeEnd,
        });
        i = found.closeEnd;
        continue;
      }
    }

    i = close + 1;
    if (selfClosing || voidEl) continue;
    if (isClose) depth = Math.max(0, depth - 1);
    else depth += 1;
  }

  if (meaningfulText || elements.length !== 1) return html;
  const only = elements[0];
  if (!/^(b|strong)$/i.test(only.tag)) return html;
  if (styleHasBold(stylesFromOpenTag(only.openTag))) return html;
  if (!DOCS_CONTAINER_CHILD.test(only.inner)) return html;
  return html.slice(0, only.openStart) + only.inner + html.slice(only.closeEnd);
}

function unwrapDocsClipboardBold(html: string, fromDocs: boolean): string {
  let result = unwrapTagsWhere(html, "b", isDocsNonBoldWrapper);
  result = unwrapTagsWhere(result, "strong", isDocsNonBoldWrapper);
  if (!fromDocs && !/docs-internal-guid-/i.test(result)) return result;
  return unwrapSingleTopLevelDocsContainer(result);
}

function styleHasBold(styles: string): boolean {
  return /font-weight\s*:\s*(bold|[6-9]00)\b/i.test(styles);
}

function styleHasItalic(styles: string): boolean {
  return /font-style\s*:\s*italic\b/i.test(styles);
}

function styleHasUnderline(styles: string): boolean {
  return /text-decoration(?:-line)?\s*:\s*[^;]*underline/i.test(styles);
}

function stripEmphasisFromStyles(styles: string): string {
  return styles
    .replace(/(?:^|;\s*)font-weight\s*:[^;]*/gi, "")
    .replace(/(?:^|;\s*)font-style\s*:[^;]*/gi, "")
    .replace(/(?:^|;\s*)text-decoration(?:-line)?\s*:[^;]*/gi, "")
    .replace(/^[\s;]+|[\s;]+$/g, "")
    .replace(/;\s*;/g, ";");
}

/**
 * Promote inline emphasis styles to semantic tags so contentEditable/Chrome
 * reliably shows bold/italic/underline after Docs/Gmail paste.
 * Only rewrites leaf spans/fonts (no nested tags), repeated until stable.
 */
function promoteInlineEmphasisStyles(html: string): string {
  let result = html;
  for (let i = 0; i < 8; i++) {
    const next = result.replace(
      /<(span|font)(\s[^>]*?)style=("([^"]*)"|'([^']*)')([^>]*)>([^<]*)<\/\1>/gi,
      (full, tag: string, before: string, _q: string, doubleStyles: string | undefined, singleStyles: string | undefined, after: string, inner: string) => {
        const styles = doubleStyles ?? singleStyles ?? "";
        const bold = styleHasBold(styles);
        const italic = styleHasItalic(styles);
        const underline = styleHasUnderline(styles);
        if (!bold && !italic && !underline) return full;

        const remaining = stripEmphasisFromStyles(styles);
        const attrs = `${before}${remaining ? ` style="${remaining}"` : ""}${after}`.replace(
          /\s+/g,
          " "
        );
        let wrapped = remaining || before.trim() || after.trim() ? `<${tag}${attrs}>${inner}</${tag}>` : inner;
        if (underline) wrapped = `<u>${wrapped}</u>`;
        if (italic) wrapped = `<em>${wrapped}</em>`;
        if (bold) wrapped = `<strong>${wrapped}</strong>`;
        return wrapped;
      }
    );
    if (next === result) break;
    result = next;
  }
  return result;
}

/**
 * Unwrap a standalone HTML document.
 * A `<body>` later in the string is a quoted message pasted into a reply.
 * Discarding everything before that tag drops the new text.
 */
function extractBodyHtml(html: string): string {
  const trimmed = html.trim();
  const isDocument =
    /^(?:<!doctype\b[^>]*>\s*)?<html\b/i.test(trimmed) || /^<body\b/i.test(trimmed);
  if (!isDocument) return html;
  const bodyMatch = trimmed.match(/<body\b[^>]*>([\s\S]*)<\/body>/i);
  return bodyMatch ? bodyMatch[1] : html;
}

/** Keep Mixmax template structure (lists, paragraphs, emphasis) for the rich-text editor. */
export function prepareMixmaxTemplateHtml(source: string): string {
  const trimmed = source.trim();
  if (!trimmed) return "";
  if (!looksLikeHtml(trimmed)) return plainTextToHtml(trimmed);

  return canonicalizeEmailHtml(
    stripEditorChromeStyles(stripDangerousHtml(trimmed).trim(), "background-and-margins")
  );
}

/**
 * Collapse double-encoded non-breaking spaces (`&amp;nbsp;`, `&amp;amp;nbsp;`, …)
 * that can appear after plain-text escaping of contentEditable entity output.
 */
export function repairDoubleEncodedNbsp(html: string): string {
  return html.replace(/&amp;(?:amp;)*nbsp;/gi, "&nbsp;");
}

/**
 * Sanitize email HTML for CRM thread storage/display.
 * Preserves lists, emphasis, links, and headings; drops scripts and chrome.
 */
export function sanitizeEmailHtml(html: string): string {
  let result = html.trim();
  if (!result) return "";
  if (!looksLikeHtml(result)) return plainTextToHtml(result);

  result = repairDoubleEncodedNbsp(extractBodyHtml(result));

  return forceLinksOpenInNewTab(
    canonicalizeEmailHtml(
      stripEditorChromeStyles(stripDangerousHtml(result).trim(), "background")
    )
  );
}

/** Sanitize HTML pasted into the draft composer (Docs/Gmail → editor). */
export function sanitizeDraftPasteHtml(html: string): string {
  let result = html.trim();
  if (!result) return "";
  if (!looksLikeHtml(result)) return plainTextToHtml(result);

  // Capture this before <body id="docs-internal-guid-…"> is stripped.
  const fromDocs = /docs-internal-guid-/i.test(result);
  result = extractBodyHtml(result);
  result = stripDangerousHtml(result).trim();
  result = stripAppleInterchangeBreaks(result);
  result = unwrapDocsClipboardBold(result, fromDocs);
  result = stripEditorChromeStyles(result, "background");
  result = promoteInlineEmphasisStyles(result);
  return canonicalizeEmailHtml(result);
}

export function normalizeDraftHtml(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return "";
  const html = looksLikeHtml(trimmed)
    ? repairDoubleEncodedNbsp(trimmed)
    : plainTextToHtml(trimmed);
  // Heal drafts already saved while the Docs <b> wrapper was still in the HTML.
  const fromDocs = /docs-internal-guid-/i.test(html);
  const unwrapped =
    fromDocs || /<(?:b|strong)\b[^>]*font-weight\s*:\s*(?:normal|400)\b/i.test(html)
      ? unwrapDocsClipboardBold(stripAppleInterchangeBreaks(html), fromDocs)
      : html;
  // Simple paragraphs with one blank line between them, matching the sent email.
  return canonicalizeEmailHtml(stripEditorChromeStyles(unwrapped, "background"));
}

/** Body text for clipboard / plain export (HTML → readable plain). */
export function threadBodyToPlainText(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return "";
  return looksLikeHtml(trimmed) ? stripHtmlToText(trimmed) : trimmed;
}
