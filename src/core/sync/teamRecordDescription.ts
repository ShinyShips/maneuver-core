import type { CanonicalSyncDocument } from './types';

/** Readable labels for a shared record. Any payload field may be missing or damaged. */
export function describeTeamRecord(document: CanonicalSyncDocument) {
  const payload = document.payload as Record<string, unknown> | null;
  const text = (value: unknown) =>
    typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const team = text(payload?.teamNumber);
  const match = text(payload?.matchNumber);
  const type = document.documentType;
  const scoutName =
    text((payload?.scout as { name?: unknown } | undefined)?.name) || text(payload?.scoutName);
  const title =
    type === 'scout-profile'
      ? 'Scout profile · ' + (scoutName || document.documentId)
      : [
          team && 'Team ' + team,
          type === 'pit-scouting-entry' ? 'Pit report' : match ? 'Match ' + match : 'Match report',
          text(payload?.matchKey),
          text(payload?.allianceColor),
        ]
          .filter(Boolean)
          .join(' · ');
  return {
    title,
    team,
    event: document.scopeKey || text(payload?.eventKey),
    scoutName: type === 'scout-profile' ? '' : scoutName,
  };
}

/** One line that a lead can match to a record in Manage Sync. */
export function summarizeTeamRecord(document: CanonicalSyncDocument): string {
  const { title, team, event, scoutName } = describeTeamRecord(document);
  const needsId = document.documentType !== 'scout-profile' && !team;
  return [title, event, scoutName, needsId && 'ID ' + document.documentId]
    .filter(Boolean)
    .join(' · ');
}
