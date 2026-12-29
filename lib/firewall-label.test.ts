import { describe, expect, it } from 'vitest';
import { parseFirewallIdentifiers } from './firewall-label';

describe('firewall label identifiers', () => {
  it('reads labeled serial and separated MAC values', () => {
    expect(parseFirewallIdentifiers('Serial Number: FTX1234ABC\nMAC Address: 00:11:22:aa:bb:cc')).toEqual({
      serial: 'FTX1234ABC',
      mac: '00:11:22:AA:BB:CC',
    });
  });

  it('reads compact MAC values when the line identifies them', () => {
    expect(parseFirewallIdentifiers('S/N ABCD-1234\nEthernet Address 001122AABBCC')).toEqual({
      serial: 'ABCD-1234',
      mac: '001122AABBCC',
    });
  });

  it('does not treat a label-only serial line as the identifier', () => {
    expect(parseFirewallIdentifiers('Serial Number:\nMAC Address: 00:11:22:AA:BB:CC')).toEqual({
      serial: '',
      mac: '00:11:22:AA:BB:CC',
    });
  });
});
