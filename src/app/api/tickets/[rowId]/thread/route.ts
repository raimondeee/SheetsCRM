/**
 * Ticket Gmail thread API.
 *
 * GET  — return overlay messages. `cache=1` skips Gmail. Otherwise sync, then return.
 * POST — send a reply via Gmail as the signed-in user, update overlay/status/
 *        user-emailed, queue sheet sync + post-send thread refresh.
 *
 * Same overlay-first / async sheet pattern as the ticket PATCH route.
 */
import { NextResponse } from "next/server";
import {
  getThreadMessages,
  getTicketOverlay,
  resolveSheetConfigForRowId,
  reopenPendingOnCustomerReply,
  resolveTicketGmailOpenUrl,
  ticketForceNewGmailThreadOnSend,
  updateTicketStatus,
} from "@/lib/overlay-db";
import { passesAirbnbUserIdResolveGate } from "@/lib/ticket-action-validation";
import { isAirbnbUserIdExempt } from "@/lib/airbnb-user-id";
import { sendReplyEmail, syncGmailThreadForTicket } from "@/lib/gmail";
import { parseOutboundAttachments } from "@/lib/outbound-attachments";
import { isCompleteEmailSubject } from "@/lib/email-subject";
import { mapCrmStatusToSheetValue } from "@/lib/status-mapper";
import { markUserEmailedOnSheet, updateCloseOutcomeOnSheet, updateSheetStatusOnSheet } from "@/lib/sheets";
import { loadTimerSettings } from "@/lib/crm-preferences-store";
import { getSignedInUser } from "@/lib/google-auth";
import { parseTicketRowId } from "@/lib/types";
import type { SheetConfig } from "@/lib/types";
import { logCrmTicketEvent } from "@/lib/crm-ticket-log";
import {
  CLOSE_OUTCOME_REQUIRED_MESSAGE,
  parseCloseOutcomeFromUnknown,
  requiresCloseOutcomeAnswers,
} from "@/lib/close-outcome";
import { withApiRequestLog } from "@/lib/ops-diagnostics";

function queueSheetSync(label: string, task: () => Promise<void>): void {
  void task().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[SheetsCRM sheet sync] ${label}:`, message);
  });
}

function queuePostSendThreadSync(params: {
  ticketRowId: string;
  requesterEmail: string;
  intakeTimestamp?: string;
}): void {
  void syncGmailThreadForTicket(params).catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[SheetsCRM Gmail] post-send thread sync (${params.ticketRowId}):`, message);
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ rowId: string }> }
) {
  return withApiRequestLog(request, "/api/tickets/:rowId/thread", () =>
    handleGet(request, context)
  );
}

async function handleGet(
  request: Request,
  { params }: { params: Promise<{ rowId: string }> }
) {
  const { rowId } = await params;
  const decoded = decodeURIComponent(rowId);
  const { searchParams } = new URL(request.url);
  const requesterEmail = searchParams.get("email") ?? "";
  const intakeTimestamp = searchParams.get("timestamp") ?? "";
  const cacheOnly = searchParams.get("cache") === "1";

  try {
    if (cacheOnly) {
      return NextResponse.json({
        messages: getThreadMessages(decoded),
        statusReopened: false,
        cached: true,
        gmailOpenUrl: resolveTicketGmailOpenUrl(decoded),
        forceNewGmailThreadOnSend: ticketForceNewGmailThreadOnSend(decoded),
      });
    }

    let messages: ReturnType<typeof getThreadMessages>;
    let statusReopened: boolean;

    if (process.env.USE_MOCK_DATA === "true") {
      messages = getThreadMessages(decoded);
      statusReopened = reopenPendingOnCustomerReply(decoded);
    } else {
      const synced = await syncGmailThreadForTicket({
        ticketRowId: decoded,
        requesterEmail,
        intakeTimestamp: intakeTimestamp || undefined,
      });
      messages = synced.messages;
      statusReopened = synced.statusReopened;
    }

    const gmailOpenUrl = resolveTicketGmailOpenUrl(decoded);

    return NextResponse.json({
      messages,
      statusReopened,
      gmailOpenUrl,
      forceNewGmailThreadOnSend: ticketForceNewGmailThreadOnSend(decoded),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Thread sync failed";

    return NextResponse.json({
      messages: getThreadMessages(decoded),
      warning: message,
      gmailOpenUrl: resolveTicketGmailOpenUrl(decoded),
      forceNewGmailThreadOnSend: ticketForceNewGmailThreadOnSend(decoded),
    });
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ rowId: string }> }
) {
  return withApiRequestLog(request, "/api/tickets/:rowId/thread", () =>
    handlePost(request, context)
  );
}

async function handlePost(
  request: Request,
  { params }: { params: Promise<{ rowId: string }> }
) {
  try {
    const { rowId } = await params;
    const decoded = decodeURIComponent(rowId);
    const body = await request.json();
    const {
      to,
      subject,
      message,
      cc,
      bcc,
      status,
      attachments: rawAttachments,
      intakeTimestamp,
      closeOutcome,
    } = body as {
      to: string;
      subject: string;
      message: string;
      cc?: string | null;
      bcc?: string | null;
      status?: string;
      attachments?: unknown;
      intakeTimestamp?: string;
      closeOutcome?: unknown;
    };

    const attachmentsResult = parseOutboundAttachments(rawAttachments);
    if (!Array.isArray(attachmentsResult)) {
      return NextResponse.json({ error: attachmentsResult.error }, { status: 400 });
    }

    const hasMessage = typeof message === "string" && message.trim().length > 0;
    if (!to || (!hasMessage && attachmentsResult.length === 0)) {
      return NextResponse.json(
        { error: "to and a message or at least one attachment are required" },
        { status: 400 }
      );
    }

    if (!subject?.trim() || !isCompleteEmailSubject(subject)) {
      return NextResponse.json({ error: "subject is required" }, { status: 400 });
    }

    const statusRaw = typeof status === "string" ? status.trim().toLowerCase() : "";
    const statusAfterSend =
      statusRaw === "resolved" || statusRaw === "solved"
        ? "resolved"
        : statusRaw === "pending"
          ? "pending"
          : statusRaw === "open"
            ? "open"
            : null;
    const parsedCloseOutcome = parseCloseOutcomeFromUnknown(closeOutcome);

    if (statusAfterSend === "resolved") {
      const overlay = getTicketOverlay(decoded);
      if (
        !passesAirbnbUserIdResolveGate({
          manualUserId: overlay.crmAirbnbUserId ?? "",
          exempt: isAirbnbUserIdExempt(overlay),
        })
      ) {
        return NextResponse.json(
          {
            error:
              "A numeric Airbnb User ID is required in Internal tools before marking resolved (or confirm No user ID).",
          },
          { status: 400 }
        );
      }
      if (requiresCloseOutcomeAnswers(overlay.status, "resolved") && !parsedCloseOutcome) {
        return NextResponse.json(
          { error: CLOSE_OUTCOME_REQUIRED_MESSAGE },
          { status: 400 }
        );
      }
    }

    const sent = await sendReplyEmail({
      ticketRowId: decoded,
      to,
      subject: subject.trim(),
      body: hasMessage ? message : "(see attachments)",
      cc: cc?.trim() || null,
      bcc: bcc?.trim() || null,
      attachments: attachmentsResult,
    });

    logCrmTicketEvent({
      ticketRowId: decoded,
      kind: "email_sent",
      summary: `Sent email to ${to}`,
      detail: {
        to,
        cc: cc?.trim() || null,
        bcc: bcc?.trim() || null,
        subject: subject.trim(),
        attachmentCount: attachmentsResult.length,
        statusAfterSend: statusAfterSend ?? "unchanged",
        gmailMessageId: sent.gmailMessageId ?? null,
      },
    });

    if (statusAfterSend) {
      const { email } = await getSignedInUser();
      const timerSettings = loadTimerSettings(email);
      updateTicketStatus(decoded, statusAfterSend, timerSettings, intakeTimestamp);
    }

    let sheetSyncQueued = false;
    if (process.env.USE_MOCK_DATA !== "true") {
      const config = resolveSheetConfigForRowId(decoded) as SheetConfig | null;
      const parsed = parseTicketRowId(decoded);
      if (config && parsed) {
        sheetSyncQueued = true;
        if (statusAfterSend) {
          const sheetStatusValue = mapCrmStatusToSheetValue(statusAfterSend);
          if (sheetStatusValue) {
            queueSheetSync("send-status", () =>
              updateSheetStatusOnSheet(config, parsed.rowNumber, sheetStatusValue)
            );
            logCrmTicketEvent({
              ticketRowId: decoded,
              kind: "sheet_write",
              summary: `Queued sheet status write (${sheetStatusValue})`,
              detail: { field: "status", value: sheetStatusValue },
            });
          }
        }
        if (parsedCloseOutcome) {
          queueSheetSync("closeOutcome", () =>
            updateCloseOutcomeOnSheet(config, parsed.rowNumber, parsedCloseOutcome)
          );
          logCrmTicketEvent({
            ticketRowId: decoded,
            kind: "sheet_write",
            summary: "Queued sheet close-outcome write",
            detail: { field: "closeOutcome" },
          });
        }
        queueSheetSync("userEmailed", () =>
          markUserEmailedOnSheet(config, parsed.rowNumber)
        );
        logCrmTicketEvent({
          ticketRowId: decoded,
          kind: "sheet_write",
          summary: "Queued sheet user-emailed flag",
          detail: { field: "userEmailed", value: "Yes" },
        });
      }
    }

    queuePostSendThreadSync({
      ticketRowId: decoded,
      requesterEmail: to,
      intakeTimestamp,
    });

    return NextResponse.json({
      message: sent,
      messages: getThreadMessages(decoded),
      sheetSyncQueued,
    });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json(
        {
          error:
            "Could not read this email (it may be too large). Try a smaller attachment.",
        },
        { status: 400 }
      );
    }
    const msg = error instanceof Error ? error.message : "Send failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
