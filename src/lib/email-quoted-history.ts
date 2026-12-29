/**
 * Separate the new writing in a thread message from the quoted history
 * the sender's mail client appended. The conversation already shows each
 * message on its own, so that copy stays collapsed unless someone opens it.
 */
import { looksLikeHtml } from "./html-utils";

const HTML_QUOTE_START =
  /<div\b[^>]*\b(?:gmail_quote\b|gmail_attr\b|id\s*=\s*["'](?:mail-editor-reference-message-container|divRplyFwdMsg|appendonsend)["'])[^>]*>|<blockquote\b[^>]*>/gi;

/** Outlook's reply rule: a top border, then From / Sent. */
const OUTLOOK_REPLY_DIVIDER =
  /<div\b[^>]*\bborder-top\s*:\s*solid\s+#(?:e1e1e1|b5c4df|ededed)\b[^>]*>/gi;

const PLAIN_QUOTE_SEPARATORS = [
  /\nOn .{10,800} wrote:\s*\n/i,
  /\n-{2,}\s*Original Message\s*-{2,}\s*\n/i,
  /\n_{5,}\s*\n/,
  /\nFrom:\s.+\nSent:\s.+\nTo:\s/i,
  /\n-{2,}\s*Forwarded message\s*-{2,}\s*\n/i,
];

function visibleText(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;|\u00a0/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\uFEFF/g, "")
    .trim();
}

/** Apple Mail leads with an "On … wrote:" cite that is not the previous thread. */
function hasNewWriting(before: string): boolean {
  const text = visibleText(before).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return false;
  const withoutLeadAttribution = text
    .replace(/^(?:On [\s\S]{10,800}? wrote:\s*)+/i, "")
    .trim();
  return withoutLeadAttribution.length > 0;
}

function quoteStartIndexes(body: string): number[] {
  const indexes: number[] = [];
  const pattern = new RegExp(HTML_QUOTE_START.source, "gi");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(body))) indexes.push(match.index);

  const divider = new RegExp(OUTLOOK_REPLY_DIVIDER.source, "gi");
  while ((match = divider.exec(body))) {
    const window = body.slice(match.index, match.index + 1800);
    if (/From:/i.test(window) && /Sent:/i.test(window)) indexes.push(match.index);
  }

  return indexes.sort((a, b) => a - b);
}

function splitHtmlQuotedHistory(body: string): { fresh: string; quoted: string } | null {
  for (const index of quoteStartIndexes(body)) {
    if (index <= 0) continue;
    const fresh = body.slice(0, index).trim();
    const quoted = body.slice(index).trim();
    if (quoted && hasNewWriting(fresh)) return { fresh, quoted };
  }
  return null;
}

function splitPlainQuotedHistory(
  body: string,
  allowChevronQuotes: boolean
): { fresh: string; quoted: string | null } {
  const normalized = body.replace(/\r\n/g, "\n");
  for (const pattern of PLAIN_QUOTE_SEPARATORS) {
    const match = normalized.match(pattern);
    if (match?.index && match.index > 0) {
      const fresh = normalized.slice(0, match.index).trim();
      const quoted = normalized.slice(match.index).trim();
      if (fresh && quoted) return { fresh, quoted };
    }
  }

  if (!allowChevronQuotes) return { fresh: body, quoted: null };

  const lines = normalized.split("\n");
  const quoteLine = lines.findIndex((line, index) => index > 0 && /^>/.test(line));
  if (quoteLine > 0) {
    const fresh = lines.slice(0, quoteLine).join("\n").trim();
    const quoted = lines.slice(quoteLine).join("\n").trim();
    if (fresh && quoted) return { fresh, quoted };
  }

  return { fresh: body, quoted: null };
}

export function splitQuotedHistory(body: string): { fresh: string; quoted: string | null } {
  const trimmed = body.trim();
  if (!trimmed) return { fresh: "", quoted: null };

  const html = looksLikeHtml(trimmed);
  if (html) {
    const split = splitHtmlQuotedHistory(trimmed);
    if (split) return split;
  }

  return splitPlainQuotedHistory(trimmed, !html);
}

/** Turn `> quoted` lines into normal paragraphs so an opened quote can be read. */
export function presentQuotedPlain(quoted: string): string {
  const normalized = quoted.replace(/\r\n/g, "\n").trim();
  const lines = normalized.split("\n");
  const nonempty = lines.filter((line) => line.trim());
  const chevron = nonempty.filter((line) => /^>/.test(line.trim()));
  if (nonempty.length === 0 || chevron.length < nonempty.length * 0.4) return normalized;
  return lines
    .map((line) => line.replace(/^\s*(?:> ?)+/, ""))
    .join("\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}
