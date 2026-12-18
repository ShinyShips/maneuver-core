/** Complete core-owned payloads for protocol tests; callers can override scenario fields. */
export function matchScoutingPayload(documentId, overrides = {}) {
  return {
    id: documentId,
    teamNumber: 3314,
    matchNumber: 1,
    matchKey: 'qm1',
    allianceColor: 'red',
    scoutName: 'Contract Scout',
    eventKey: '2026miket',
    gameData: {},
    timestamp: 100,
    ...overrides,
  };
}
