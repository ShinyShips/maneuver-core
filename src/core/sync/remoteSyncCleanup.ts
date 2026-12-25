import type { CanonicalDocumentTarget, CanonicalDocumentType } from './types';
import {
  getSupportedRemoteSyncBackend,
  type CleanupProvisioningInvitation,
} from './supportedRemoteSyncBackend';

const CANONICAL_DOCUMENT_TYPES = new Set<CanonicalDocumentType>([
  'match-scouting-entry',
  'pit-scouting-entry',
  'scout-profile',
]);

export type ParseCleanupProvisioningArtifactResult =
  | { ok: true; artifact: CleanupProvisioningInvitation }
  | { ok: false; error: string };

export function parseDatasetCleanupProvisioningArtifact(
  rawArtifact: string
): ParseCleanupProvisioningArtifactResult {
  return getSupportedRemoteSyncBackend().decodeCleanupProvisioningArtifact(rawArtifact);
}

export function parseCleanupDocumentTargets(rawTargets: string): CanonicalDocumentTarget[] {
  const targets = rawTargets
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const separatorIndex = line.indexOf('|');
      const documentType = line.slice(0, separatorIndex).trim() as CanonicalDocumentType;
      const documentId = line.slice(separatorIndex + 1).trim();

      if (separatorIndex < 1 || !CANONICAL_DOCUMENT_TYPES.has(documentType) || !documentId) {
        throw new Error(`Invalid cleanup target "${line}". Use document-type|document-id.`);
      }
      return { documentType, documentId };
    });

  return [
    ...new Map(
      targets.map(target => [`${target.documentType}:${target.documentId}`, target])
    ).values(),
  ];
}
