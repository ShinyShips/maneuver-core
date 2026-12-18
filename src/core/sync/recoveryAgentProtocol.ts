export const RECOVERY_AGENT_PROTOCOL_VERSION = 2 as const;
export const RECOVERY_AGENT_NONCE_HEADER = 'x-maneuver-recovery-nonce';
export const RECOVERY_AGENT_PROTOCOL_VERSION_HEADER = 'x-maneuver-recovery-protocol-version';

export interface RecoveryAgentHealth {
  protocolVersion: typeof RECOVERY_AGENT_PROTOCOL_VERSION;
  status: 'ready';
  checkedAt: number;
  deploymentFingerprint: string;
  maxPortableSnapshotBytes: number;
}

export interface RecoveryAgentSuccess<TData> {
  ok: true;
  data: TData;
}

export interface RecoveryAgentFailure {
  ok: false;
  error: {
    code: string;
    message: string;
  };
}

export type RecoveryAgentResponse<TData> = RecoveryAgentSuccess<TData> | RecoveryAgentFailure;

export class RecoveryAgentRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'RecoveryAgentRequestError';
  }
}
