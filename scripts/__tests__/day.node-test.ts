import assert from 'node:assert/strict';
import test from 'node:test';
import { formatDay } from '../../src/lib/day.ts';

test('a recorded day is the same day in every time zone', () => {
  const zone = process.env.TZ;
  try {
    for (const place of ['Pacific/Kiritimati', 'UTC', 'Pacific/Pago_Pago']) {
      process.env.TZ = place;
      const expected = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.UTC(2026, 11, 12));
      assert.equal(formatDay('2026-12-12'), expected);
      assert.equal(formatDay('2026-12-12T23:59:59Z'), expected);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test('text that is not a date is shown as it is', () => {
  assert.equal(formatDay('unknown'), 'unknown');
});
