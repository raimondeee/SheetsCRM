"use client";

import { memo, type MouseEvent } from "react";
import { presentQuotedPlain, splitQuotedHistory } from "@/lib/email-quoted-history";
import { looksLikeHtml, sanitizeEmailHtml } from "@/lib/html-utils";

interface ThreadMessageBodyProps {
  body: string;
  className?: string;
}

function hasActiveTextSelection(container: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  if (!selection.toString()) return false;
  const anchor = selection.anchorNode;
  return Boolean(anchor && container.contains(anchor));
}

function openThreadLinkInNewTab(event: MouseEvent<HTMLElement>) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest("a");
  if (!anchor || !anchor.href) return;
  // Let modified clicks / middle-click use the browser default (already target=_blank).
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  if (event.button !== 0) return;
  // Selecting text that includes a link must not navigate / clear the selection.
  if (hasActiveTextSelection(event.currentTarget)) return;
  event.preventDefault();
  window.open(anchor.href, "_blank", "noopener,noreferrer");
}

function MessageBodyContent({
  body,
  className,
}: {
  body: string;
  className: string;
}) {
  const trimmed = body.trim();
  if (!trimmed) return null;

  if (looksLikeHtml(trimmed)) {
    return (
      <div
        className={`thread-message-body text-sm ${className}`.trim()}
        dangerouslySetInnerHTML={{ __html: sanitizeEmailHtml(trimmed) }}
        onClick={openThreadLinkInNewTab}
      />
    );
  }

  return <p className={`whitespace-pre-wrap text-sm ${className}`.trim()}>{body}</p>;
}

/**
 * Render a CRM thread message body.
 * HTML bodies keep draft/Gmail spacing + formatting; plain text uses pre-wrap.
 * Links always open in a new tab. Quoted history stays behind a Gmail-style
 * ellipsis; the thread already shows each message on its own.
 */
function ThreadMessageBodyComponent({ body, className = "" }: ThreadMessageBodyProps) {
  const trimmed = body.trim();
  if (!trimmed) return null;
  const { fresh, quoted } = splitQuotedHistory(trimmed);
  const quotedDisplay =
    quoted && !looksLikeHtml(quoted) ? presentQuotedPlain(quoted) : quoted;

  return (
    <div className="mt-2">
      <MessageBodyContent body={fresh} className={className} />
      {quotedDisplay ? (
        <details className="thread-quoted-history">
          <summary aria-label="Quoted earlier messages">
            <span aria-hidden="true">···</span>
          </summary>
          <div className="thread-quoted-history-body">
            <MessageBodyContent body={quotedDisplay} className={className} />
          </div>
        </details>
      ) : null}
    </div>
  );
}

export const ThreadMessageBody = memo(ThreadMessageBodyComponent);
