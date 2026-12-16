import type { Ticket } from "./types";
import { EXAMPLE_SPREADSHEET_ID } from "./default-sheet-config";
import { emptyLinkedCases } from "./linked-cases";
import { mergeOverlayOntoTicket } from "./overlay-db";
import { DEFAULT_TIMER_SETTINGS, type TimerSettings } from "./timer-settings";

/** Mock tickets mirroring example sheet column layout (K/M/R/N positions) */
export function getMockTickets(
  timerSettings: TimerSettings = DEFAULT_TIMER_SETTINGS
): Ticket[] {
  const base: Omit<
    Ticket,
    | "status"
    | "statusChangedAt"
    | "pendingReopenHours"
    | "gmailOpenUrl"
    | "gmailLinkArchivedAt"
    | "forceNewGmailThreadOnSend"
    | "linkedCases"
    | "slaHours"
    | "slaDueAt"
    | "slaBreached"
    | "lastResponseAt"
    | "needsInitialResponse"
  >[] = [
    {
      rowId: `${EXAMPLE_SPREADSHEET_ID}:Form Responses:2`,
      rowNumber: 2,
      spreadsheetId: EXAMPLE_SPREADSHEET_ID,
      sheetName: "Form Responses",
      timestamp: "2026-06-07 09:14:22",
      requesterEmail: "alex.morgan@acmecorp.com",
      columnD: "alex.morgan@acmecorp.com",
      requesterName: "Alex Morgan",
      headerField: "",
      uiFields: {},
      subject: "Billing discrepancy on invoice #8842",
      crmSubjectLabel: "",
      description:
        "We were charged twice for the March subscription. Please review and issue a credit.",
      contactReason: "Billing",
      marketManager: "Jordan Lee <jordan.lee@ext.airbnb.com>",
      sheetStatus: "Awaiting review",
      sheetCaseSummary: "Double charge confirmed on 3/15. Credit pending.",
      adminNotes: "",
      airbnbUserId: "USR-8842",
      reservationCode: "HMQW5Y3BCF",
      claimNumber: "CLSF-06100223",
      listingId: "1441333127016254063",
      inFavorOfHost: "",
      csInTheWrong: "",
      remediationSuccessful: "",
      internalTools: {
        k: "https://admin.internal.example/customers/CUST-8842",
        m: "https://dashboard.internal.example/accounts/ACC-12091",
        r: "REF-2026-8842-BILL",
      },
      raw: {},
    },
    {
      rowId: `${EXAMPLE_SPREADSHEET_ID}:Form Responses:3`,
      rowNumber: 3,
      spreadsheetId: EXAMPLE_SPREADSHEET_ID,
      sheetName: "Form Responses",
      timestamp: "2026-06-07 11:30:05",
      requesterEmail: "sarah.kim@northwind.io",
      columnD: "sarah.kim@northwind.io",
      requesterName: "Sarah Kim",
      headerField: "",
      uiFields: {},
      subject: "API rate limit increase request",
      crmSubjectLabel: "",
      description: "Our production traffic spiked. Need temporary rate limit bump for 48h.",
      contactReason: "API access",
      marketManager: "sam.patel@ext.airbnb.com",
      sheetStatus: "In progress",
      sheetCaseSummary: "Temporary bump approved through Friday.",
      adminNotes: "",
      airbnbUserId: "USR-3310",
      reservationCode: "",
      claimNumber: "",
      listingId: "",
      inFavorOfHost: "",
      csInTheWrong: "",
      remediationSuccessful: "",
      internalTools: {
        k: "https://admin.internal.example/customers/CUST-3310",
        m: "https://metrics.internal.example/tenants/TNT-991",
        r: "REF-2026-3310-API",
      },
      raw: {},
    },
    {
      rowId: `${EXAMPLE_SPREADSHEET_ID}:Form Responses:4`,
      rowNumber: 4,
      spreadsheetId: EXAMPLE_SPREADSHEET_ID,
      sheetName: "Form Responses",
      timestamp: "2026-06-08 08:02:17",
      requesterEmail: "devops@brightline.co",
      columnD: "devops@brightline.co",
      requesterName: "Brightline DevOps",
      headerField: "",
      uiFields: {},
      subject: "SSO configuration failing for Okta",
      crmSubjectLabel: "",
      description: "SAML assertion rejected after cert rotation yesterday.",
      contactReason: "SSO / Login",
      marketManager: "Alex Kim",
      sheetStatus: "New",
      sheetCaseSummary: "",
      adminNotes: "",
      airbnbUserId: "USR-5501",
      reservationCode: "",
      claimNumber: "",
      listingId: "",
      inFavorOfHost: "",
      csInTheWrong: "",
      remediationSuccessful: "",
      internalTools: {
        k: "https://admin.internal.example/customers/CUST-5501",
        m: "https://sso.internal.example/orgs/ORG-5501",
        r: "REF-2026-5501-SSO",
      },
      raw: {},
    },
  ];

  return base.map((t) =>
    mergeOverlayOntoTicket({
      ...t,
      status: "new",
      statusChangedAt: null,
      pendingReopenHours: null,
      gmailOpenUrl: null,
      gmailLinkArchivedAt: null,
      forceNewGmailThreadOnSend: false,
      linkedCases: emptyLinkedCases(),
      slaHours: timerSettings.defaultSlaHours,
      slaDueAt: null,
      slaBreached: false,
      lastResponseAt: null,
      needsInitialResponse: false,
    }, undefined, timerSettings)
  );
}
