export const switchChevron = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';

export function refreshButton() {
  return '<button type="button" class="text-button refresh-button" data-op="refresh" aria-label="Refresh records"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M19.2 8a8 8 0 1 0 .6 6M19 3v5h-5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Refresh</span></button>';
}

// Reorder approved fields without inventing a title or modifying the release.
export function releaseIdentity(record, typeLabel) {
  const title = String(record.title ?? "");
  const matter = String(record.matterLabel ?? "");
  if (record.kind === "update" && matter && title.trim().toLowerCase() === typeLabel.toLowerCase()) {
    return { heading: matter, matter: "", marker: title };
  }
  return { heading: title, matter, marker: typeLabel };
}

export function recipientAccess(membership) {
  return (["review","live"].includes(membership?.scope) && membership.role === "client") ||
    (membership?.scope === "review" && membership.role === "review_operator") ||
    (membership?.scope === "live" && ["attorney","managing_partner","admin"].includes(membership.role) && membership.client_access === true);
}
