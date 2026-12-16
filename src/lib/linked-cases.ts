/** Collapsed rail shows this many slots; expand reveals the rest. */
export const LINKED_CASE_COLLAPSED_COUNT = 3;
export const LINKED_CASE_SLOT_COUNT = 6;

export const LINKED_CASE_COLUMNS = [
  "linked_case_1",
  "linked_case_2",
  "linked_case_3",
  "linked_case_4",
  "linked_case_5",
  "linked_case_6",
] as const;

export type LinkedCaseIndex = 0 | 1 | 2 | 3 | 4 | 5;
export type LinkedCases = [string, string, string, string, string, string];

export function emptyLinkedCases(): LinkedCases {
  return ["", "", "", "", "", ""];
}

export function isLinkedCaseIndex(index: unknown): index is LinkedCaseIndex {
  return (
    typeof index === "number" &&
    Number.isInteger(index) &&
    index >= 0 &&
    index < LINKED_CASE_SLOT_COUNT
  );
}

/** Pad or trim stored values to the six overlay slots. */
export function normalizeLinkedCases(
  values: readonly (string | null | undefined)[] | null | undefined
): LinkedCases {
  const source = values ?? [];
  return [
    source[0]?.trim() ?? "",
    source[1]?.trim() ?? "",
    source[2]?.trim() ?? "",
    source[3]?.trim() ?? "",
    source[4]?.trim() ?? "",
    source[5]?.trim() ?? "",
  ];
}

/** True when a slot past the collapsed three already has a saved case. */
export function linkedCasesUseExpandedSlots(cases: readonly string[]): boolean {
  return cases
    .slice(LINKED_CASE_COLLAPSED_COUNT, LINKED_CASE_SLOT_COUNT)
    .some((value) => value.trim().length > 0);
}

export interface ParsedLinkedCase {
  label: string;
  url: string | null;
}

export function resolveExternalHref(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^www\./i.test(trimmed)) return `https://${trimmed}`;
  return null;
}

function shortLabelForUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, "") || url;
  } catch {
    return url.length > 48 ? `${url.slice(0, 48)}…` : url;
  }
}

/** Parse stored linked case value (label\\nurl or legacy URL-only). */
export function parseLinkedCase(stored: string): ParsedLinkedCase {
  const trimmed = stored.trim();
  if (!trimmed) return { label: "", url: null };

  const newlineMatch = trimmed.match(/\r?\n/);
  if (newlineMatch && newlineMatch.index != null) {
    const label = trimmed.slice(0, newlineMatch.index).trim();
    const urlText = trimmed.slice(newlineMatch.index + newlineMatch[0].length).trim();
    const url = resolveExternalHref(urlText);
    return {
      label: label || (url ? shortLabelForUrl(url) : urlText),
      url,
    };
  }

  const url = resolveExternalHref(trimmed);
  if (url) {
    return { label: shortLabelForUrl(url), url };
  }

  return { label: trimmed, url: null };
}

/** Text shown in the edit textarea. */
export function formatLinkedCaseForEdit(stored: string): string {
  const trimmed = stored.trim();
  if (!trimmed) return "";

  const parsed = parseLinkedCase(trimmed);
  if (!parsed.url) return parsed.label;
  if (!parsed.label || parsed.label === shortLabelForUrl(parsed.url)) {
    return parsed.url;
  }
  return `${parsed.label}\n${parsed.url}`;
}

/** Serialize separate label and URL fields for overlay storage. */
export function serializeLinkedCaseFields(label: string, urlText: string): string {
  const trimmedLabel = label.trim();
  const trimmedUrl = urlText.trim();
  if (!trimmedLabel && !trimmedUrl) return "";

  const url = resolveExternalHref(trimmedUrl);
  if (url) {
    return trimmedLabel ? `${trimmedLabel}\n${url}` : url;
  }
  return trimmedLabel || trimmedUrl;
}

/** Serialize textarea draft for overlay storage. */
export function serializeLinkedCaseFromDraft(draft: string): string {
  const lines = draft
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) return "";
  if (lines.length === 1) {
    const only = lines[0];
    return resolveExternalHref(only) ? only : only;
  }

  const label = lines[0];
  const urlText = lines.slice(1).join(" ").trim();
  const url = resolveExternalHref(urlText);
  if (!url) return draft.trim();
  return `${label}\n${url}`;
}
