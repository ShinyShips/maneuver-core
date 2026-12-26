import { describe, expect, it } from 'vitest';
import { buildCompactPacketJson, parseScannedFountainPacket } from './fountainPacket';

describe('fountainPacket compatibility', () => {
  it('parses compact packet format used by generator', () => {
    const json = buildCompactPacketJson({
      type: 'scouting_fountain_packet',
      sessionId: 'session_123',
      packetId: 7,
      totalPackets: 42,
      data: 'abcd'
    });

    const parsed = parseScannedFountainPacket(json);

    expect(parsed).not.toBeNull();
    expect(parsed?.type).toBe('scouting_fountain_packet');
    expect(parsed?.sessionId).toBe('session_123');
    expect(parsed?.packetId).toBe(7);
    expect(parsed?.totalPackets).toBe(42);
    expect(parsed?.data).toBe('abcd');
  });

  it('parses legacy packet format for backward compatibility', () => {
    const json = JSON.stringify({
      type: 'scouting_fountain_packet',
      sessionId: 'legacy_session',
      packetId: 3,
      totalPackets: 18,
      data: 'xyz',
      k: 10,
      bytes: 200,
      checksum: '1234',
      indices: [1, 2]
    });

    const parsed = parseScannedFountainPacket(json);

    expect(parsed).not.toBeNull();
    expect(parsed?.type).toBe('scouting_fountain_packet');
    expect(parsed?.sessionId).toBe('legacy_session');
    expect(parsed?.packetId).toBe(3);
    expect(parsed?.totalPackets).toBe(18);
    expect(parsed?.data).toBe('xyz');
    expect(parsed?.indices).toEqual([1, 2]);
  });

  it('returns null for invalid packet payload', () => {
    expect(parseScannedFountainPacket('not-json')).toBeNull();
    expect(parseScannedFountainPacket(JSON.stringify({ foo: 'bar' }))).toBeNull();
  });
});
