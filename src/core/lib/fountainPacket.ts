export interface FountainPacket {
  type: string;
  sessionId: string;
  packetId: number;
  totalPackets?: number;
  data: string;
  k?: number;
  bytes?: number;
  checksum?: string;
  indices?: number[];
}

interface CompactFountainPacket {
  t?: string;
  s?: string;
  i?: number;
  n?: number;
  d?: string;
  v?: number;
}

export function buildCompactPacketJson(packet: {
  type: string;
  sessionId: string;
  packetId: number;
  totalPackets?: number;
  data: string;
}): string {
  return JSON.stringify({
    t: packet.type,
    s: packet.sessionId,
    i: packet.packetId,
    n: packet.totalPackets,
    v: 1,
    d: packet.data
  });
}

export function parseScannedFountainPacket(rawValue: string): FountainPacket | null {
  try {
    const parsed = JSON.parse(rawValue) as FountainPacket & CompactFountainPacket;

    if (parsed.t && parsed.s && parsed.i !== undefined && parsed.d) {
      return {
        type: parsed.t,
        sessionId: parsed.s,
        packetId: parsed.i,
        totalPackets: parsed.n,
        data: parsed.d
      };
    }

    // The older format, with full field names
    if (parsed.type && parsed.sessionId && parsed.packetId !== undefined && parsed.data) {
      return parsed;
    }

    return null;
  } catch {
    return null;
  }
}
