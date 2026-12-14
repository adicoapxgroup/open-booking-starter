import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { BookingError, candidateSlots, createBookingStore } from '../booking.mjs';
import { appointmentCalendar } from '../calendar.mjs';
import { createBookingServer } from '../server.mjs';

const now = () => Date.parse('2026-04-06T08:00:00Z');
const schedule = {
  timeZone: 'UTC', weekdays: [1, 2, 3, 4, 5], openMinute: 540,
  closeMinute: 720, durationMinutes: 30, horizonDays: 2,
};
const credentials = () => ({ reference: randomUUID(), secret: randomBytes(32).toString('hex') });
const getSlot = (store, index = 0) => store.availability().slots[index];

function testStore(t) {
  const store = createBookingStore({ databasePath: ':memory:', schedule, now });
  t.after(() => store.close());
  return store;
}

async function listen(t, databasePath = ':memory:') {
  const server = createBookingServer({ databasePath, hostSchedule: schedule, now });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function call(base, path, { method = 'GET', details, secret, headers = {} } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(details ? { 'Content-Type': 'application/json' } : {}),
      ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
      ...headers,
    },
    body: details ? JSON.stringify(details) : undefined,
  });
  return { status: response.status, data: await response.json() };
}

test('one slot can be confirmed once across two server connections', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'booking-test-'));
  const path = join(directory, 'bookings.sqlite');
  const primary = await listen(t, path);
  const secondary = await listen(t, path);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { data: { slots } } = await call(primary, '/api/availability');
  const start = slots[0].start;
  const responses = await Promise.all([primary, secondary].map(base =>
    call(base, '/api/bookings', { method: 'POST', details: { ...credentials(), start } })));
  assert.deepEqual(responses.map(result => result.status).sort(), [201, 409]);
  const { data } = await call(secondary, '/api/availability');
  assert.ok(data.slots.every(slot => slot.start !== start));
});

test('exact create retry preserves the booking reference and a changed request conflicts', t => {
  const store = testStore(t);
  const initial = { ...credentials(), start: getSlot(store).start };
  const booking = store.create(initial);
  assert.deepEqual(store.create(initial), booking);
  assert.throws(() => store.create({ ...initial, start: getSlot(store).start }), { status: 409 });
  assert.deepEqual(store.get(initial.reference, initial.secret), booking);
});

test('rescheduling moves the booking and a stale revision changes neither slot', t => {
  const store = testStore(t);
  const secret = credentials();
  const oldSlot = getSlot(store);
  const nextSlot = getSlot(store, 1);
  const another = getSlot(store, 2);
  const original = store.create({ ...secret, start: oldSlot.start });
  const moved = store.reschedule(secret.reference, secret.secret, { start: nextSlot.start, revision: original.revision });
  assert.equal(moved.revision, 2);
  assert.equal(moved.start, nextSlot.start);
  assert.throws(() => store.reschedule(secret.reference, secret.secret, {
    start: another.start, revision: original.revision,
  }), { status: 409 });
  assert.deepEqual(store.get(secret.reference, secret.secret), moved);
  const starts = store.availability().slots.map(slot => slot.start);
  assert.ok(starts.includes(oldSlot.start) && starts.includes(another.start) && !starts.includes(nextSlot.start));
});

test('rescheduling to an occupied slot rolls back and preserves both bookings', t => {
  const store = testStore(t);
  const a = credentials();
  const b = credentials();
  const first = store.create({ ...a, start: getSlot(store).start });
  const second = store.create({ ...b, start: getSlot(store).start });
  assert.throws(() => store.reschedule(a.reference, a.secret, {
    start: second.start, revision: first.revision,
  }), { status: 409 });
  assert.deepEqual(store.get(a.reference, a.secret), first);
  assert.deepEqual(store.get(b.reference, b.secret), second);
});

test('cancellation frees the slot and is idempotent on retry', t => {
  const store = testStore(t);
  const ownership = credentials();
  const start = getSlot(store).start;
  const initial = store.create({ ...ownership, start });
  assert.throws(() => store.cancel(ownership.reference, ownership.secret, { revision: 3 }), { status: 409 });
  const cancellation = store.cancel(ownership.reference, ownership.secret, { revision: initial.revision });
  assert.equal(cancellation.status, 'cancelled');
  assert.equal(cancellation.revision, 2);
  assert.deepEqual(store.cancel(ownership.reference, ownership.secret, { revision: initial.revision }), cancellation);
  assert.equal(store.create({ ...credentials(), start }).start, start);
});

test('lookup and changes require the matching booking management code', async t => {
  const base = await listen(t);
  const { data: { slots } } = await call(base, '/api/availability');
  const ownerA = credentials();
  const ownerB = credentials();
  const [, next] = await Promise.all([ownerA, ownerB].map((owner, index) =>
    call(base, '/api/bookings', { method: 'POST', details: { ...owner, start: slots[index].start } })));
  const url = `/api/bookings/${ownerB.reference}`;
  for (const secret of [undefined, 'invalid', ownerA.secret]) {
    const calls = [
      [url, {}],
      [url + '/reschedule', { method: 'POST', details: { start: slots[2].start, revision: 1 } }],
      [url + '/cancel', { method: 'POST', details: { revision: 1 } }],
    ];
    for (const [path, options] of calls) {
      assert.deepEqual(await call(base, path, { ...options, secret }), {
        status: 404, data: { error: 'Booking unavailable.' },
      });
    }
  }
  assert.deepEqual((await call(base, url, { secret: ownerB.secret })).data, next.data);
  assert.equal(next.data.secret, undefined);
});

test('the spring DST gap removes nonexistent starts', () => {
  const hours = { ...schedule, timeZone: 'America/New_York', weekdays: [0],
    openMinute: 60, closeMinute: 240, durationMinutes: 60, horizonDays: 1 };
  const starts = candidateSlots(hours, Date.parse('2026-03-08T05:00:00Z'));
  assert.deepEqual(starts.map(start => new Date(start).toISOString()), [
    '2026-03-08T06:00:00.000Z', '2026-03-08T07:00:00.000Z',
  ]);
});

test('the fall DST fold keeps both occurrences as distinct UTC instants', () => {
  const hours = { ...schedule, timeZone: 'America/New_York', weekdays: [0],
    openMinute: 60, closeMinute: 180, durationMinutes: 60, horizonDays: 1 };
  const starts = candidateSlots(hours, Date.parse('2026-11-01T04:00:00Z'));
  assert.deepEqual(starts.map(start => new Date(start).toISOString()), [
    '2026-11-01T05:00:00.000Z', '2026-11-01T06:00:00.000Z', '2026-11-01T07:00:00.000Z',
  ]);
});

test('a skipped Apia calendar date has no slots and adjoining dates keep their UTC starts', () => {
  const hours = {
    ...schedule,
    timeZone: 'Pacific/Apia',
    weekdays: [4, 5, 6],
    openMinute: 9 * 60,
    closeMinute: 9 * 60 + 30,
    durationMinutes: 30,
    horizonDays: 3,
  };
  const starts = candidateSlots(hours, Date.parse('2011-12-29T10:00:00Z'));
  const dateFormatter = new Intl.DateTimeFormat('en', {
    timeZone: hours.timeZone,
    calendar: 'gregory',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const localDates = starts.map(start => {
    const parts = Object.fromEntries(dateFormatter.formatToParts(new Date(start))
      .filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  });

  assert.deepEqual(starts.map(start => new Date(start).toISOString()), [
    '2011-12-29T19:00:00.000Z',
    '2011-12-30T19:00:00.000Z',
  ]);
  assert.deepEqual(localDates, ['2011-12-29', '2011-12-31']);
});

test('a late booking, out-of-grid instant and inactive weekday are unavailable', t => {
  const store = testStore(t);
  for (const date of ['2026-04-06T07:59:00Z', '2026-04-06T09:01:00Z', '2026-04-12T09:00:00Z']) {
    assert.throws(() => store.create({ ...credentials(), start: Date.parse(date) }), BookingError);
  }
});

test('on-disk booking survives restart and stores only the management-code digest', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'booking-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'bookings.sqlite');
  const options = { databasePath, schedule, now };
  const first = createBookingStore(options);
  const owner = credentials();
  const initial = first.create({ ...owner, start: getSlot(first).start });
  first.close();
  const inspector = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const row = inspector.prepare('SELECT hex(secret_hash) AS digest FROM bookings').get();
    assert.equal(row.digest.toLowerCase(), createHash('sha256').update(owner.secret).digest('hex'));
    assert.equal(inspector.prepare('SELECT count(*) AS total FROM schedule').get().total, 1);
  } finally {
    inspector.close();
  }
  const reopened = createBookingStore(options);
  try {
    assert.deepEqual(reopened.get(owner.reference, owner.secret), initial);
  } finally {
    reopened.close();
  }
});

test('HTTP serves the local UI and applies no-store and document security headers', async t => {
  const base = await listen(t);
  const response = await fetch(base + '/');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Book an appointment/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await fetch(base + '/app.js')).status, 200);
  assert.equal((await fetch(base + '/styles.css')).status, 200);
});

test('HTTP accepts local JSON and rejects a different browser origin', async t => {
  const base = await listen(t);
  const { data: { slots } } = await call(base, '/api/availability');
  const details = { ...credentials(), start: slots[0].start };
  assert.equal((await call(base, '/api/bookings', {
    method: 'POST', details, headers: { Origin: 'https://example.invalid' },
  })).status, 403);
  assert.equal((await call(base, '/api/bookings', {
    method: 'POST', details, headers: { Origin: base },
  })).status, 201);
});

test('notice and closure rules apply to advertised slots and confirmed writes', t => {
  const rules = { ...schedule, closedDates: ['2026-04-07'], minimumNoticeMinutes: 90 };
  const store = createBookingStore({ databasePath: ':memory:', schedule: rules, now });
  t.after(() => store.close());
  const slots = store.availability().slots;
  assert.equal(slots[0].start, Date.parse('2026-04-06T09:30:00Z'));
  assert.equal(slots.length, 5);
  for (const date of ['2026-04-06T09:00:00Z', '2026-04-07T10:00:00Z']) {
    assert.throws(() => store.create({ ...credentials(), start: Date.parse(date) }), { status: 409 });
  }
  assert.equal(store.create({ ...credentials(), start: slots[0].start }).start, slots[0].start);
  for (const overrides of [{ closedDates: ['2026-02-29'] }, { minimumNoticeMinutes: -1 }, { bufferMinutes: 721 }]) {
    assert.throws(() => createBookingStore({ databasePath: ':memory:', schedule: { ...rules, ...overrides }, now }),
      TypeError);
  }
});

test('closed dates use the host calendar across UTC day boundaries', () => {
  const host = { ...schedule, timeZone: 'Pacific/Auckland', openMinute: 0, closeMinute: 60,
    closedDates: ['2026-04-06'] };
  const starts = candidateSlots(host, Date.parse('2026-04-05T12:00:00Z'));
  assert.deepEqual(starts.map(start => new Date(start).toISOString()), [
    '2026-04-06T12:00:00.000Z', '2026-04-06T12:30:00.000Z',
  ]);
});

test('buffer blocks adjacent bookings and releases them on move or cancel', t => {
  const store = createBookingStore({ databasePath: ':memory:', schedule: { ...schedule, bufferMinutes: 30 }, now });
  t.after(() => store.close());
  const [before, chosen, adjacent, boundary, afterBoundary] = store.availability().slots;
  const owner = credentials();
  const first = store.create({ ...owner, start: chosen.start });
  let starts = store.availability().slots.map(slot => slot.start);
  assert.ok(!starts.includes(before.start) && !starts.includes(adjacent.start) && starts.includes(boundary.start));
  assert.throws(() => store.create({ ...credentials(), start: before.start }), { status: 409 });
  const moved = store.reschedule(owner.reference, owner.secret, { start: adjacent.start, revision: first.revision });
  starts = store.availability().slots.map(slot => slot.start);
  assert.ok(starts.includes(before.start) && !starts.includes(boundary.start) && starts.includes(afterBoundary.start));
  store.cancel(owner.reference, owner.secret, { revision: moved.revision });
  assert.ok(store.availability().slots.some(slot => slot.start === boundary.start));
});

test('a half-hour fall transition preserves both repeated local starts', () => {
  const host = { ...schedule, timeZone: 'Australia/Lord_Howe', weekdays: [0],
    openMinute: 90, closeMinute: 120, durationMinutes: 30, horizonDays: 1 };
  const starts = candidateSlots(host, Date.parse('2026-04-04T14:00:00Z'));
  assert.deepEqual(starts.map(start => new Date(start).toISOString()), [
    '2026-04-04T14:30:00.000Z', '2026-04-04T15:00:00.000Z',
  ]);
});

test('calendar attachment is authenticated, uses a stable UID and reflects the latest revision', async t => {
  const base = await listen(t);
  const { data: { slots } } = await call(base, '/api/availability');
  const owner = credentials();
  const path = `/api/bookings/${owner.reference}`;
  const create = await call(base, '/api/bookings', { method: 'POST', details: { ...owner, start: slots[0].start } });
  assert.equal(create.status, 201);
  for (const secret of [undefined, credentials().secret]) {
    assert.equal((await call(base, path + '/calendar', { secret })).status, 404);
  }
  const headers = { Authorization: `Bearer ${owner.secret}` };
  const calendar = async () => {
    const response = await fetch(base + path + '/calendar', { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/calendar; charset=utf-8');
    assert.equal(response.headers.get('content-disposition'), 'attachment; filename="appointment.ics"');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.text();
    assert.ok(body.endsWith('END:VCALENDAR\r\n') && body.includes(`UID:${owner.reference}@booking-starter\r\n`));
    assert.ok(body.includes('DTSTAMP:20260406T080000Z\r\n') && !body.includes(owner.secret));
    assert.ok(!body.replaceAll('\r\n', '').includes('\n'));
    return body;
  };
  assert.match(await calendar(), /DTSTART:20260406T090000Z\r\n[\s\S]+SEQUENCE:0\r\nSTATUS:CONFIRMED/);
  const moved = await call(base, path + '/reschedule', {
    method: 'POST', secret: owner.secret, details: { revision: 1, start: slots[2].start },
  });
  assert.equal(moved.status, 200);
  assert.match(await calendar(), /DTSTART:20260406T100000Z\r\n[\s\S]+SEQUENCE:1\r\nSTATUS:CONFIRMED/);
  const cancelled = await call(base, path + '/cancel', {
    method: 'POST', secret: owner.secret, details: { revision: 2 },
  });
  assert.equal(cancelled.status, 200);
  assert.match(await calendar(), /SEQUENCE:2\r\nSTATUS:CANCELLED/);
  assert.throws(() => appointmentCalendar({ ...create.data, reference: owner.reference + '\r\nSUMMARY:Other' }),
    TypeError);
});

test('legacy migration and a restored snapshot keep credentials and revisions', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'booking-restore-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'original.sqlite');
  const backupPath = join(directory, 'backup.sqlite');
  const owner = credentials();
  const initialStore = createBookingStore({ databasePath, schedule, now });
  const initial = initialStore.create({ ...owner, start: getSlot(initialStore).start });
  initialStore.close();
  const legacy = new DatabaseSync(databasePath);
  legacy.exec('ALTER TABLE bookings DROP COLUMN updated_ms');
  legacy.close();

  const timestamp = now() + 60_000;
  const upgraded = createBookingStore({ databasePath, schedule, now: () => timestamp });
  try {
    assert.deepEqual(upgraded.get(owner.reference, owner.secret), { ...initial, updated: timestamp });
    const moved = upgraded.reschedule(owner.reference, owner.secret, {
      start: getSlot(upgraded).start, revision: initial.revision,
    });
    const backupScript = fileURLToPath(new URL('../examples/backup.mjs', import.meta.url));
    const backup = () => spawnSync(process.execPath, [backupScript, databasePath, backupPath], { encoding: 'utf8' });
    const created = backup();
    assert.equal(created.status, 0, created.stderr);
    assert.equal(backup().status, 1);
    const restored = createBookingStore({ databasePath: backupPath, schedule, now });
    try {
      assert.deepEqual(restored.get(owner.reference, owner.secret), moved);
    } finally {
      restored.close();
    }
  } finally {
    upgraded.close();
  }
});
