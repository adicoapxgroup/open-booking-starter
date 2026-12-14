import { createHash, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const DAY = 86_400_000;
const MINUTE = 60_000;
const REFERENCE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SECRET = /^[0-9a-f]{64}$/;
const digest = value => createHash('sha256').update(value).digest();
const dummyDigest = digest('');

export class BookingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function localClock(zone) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, calendar: 'gregory', numberingSystem: 'latn',
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  });
  return instant => {
    const parts = Object.fromEntries(formatter.formatToParts(instant)
      .filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  };
}

function getSchedule(schedule) {
  const { timeZone, weekdays, openMinute, closeMinute, durationMinutes, horizonDays } = schedule;
  if (typeof timeZone !== 'string' || !timeZone) throw new TypeError('Provide an IANA time zone.');
  localClock(timeZone);
  if (!Array.isArray(weekdays) || !weekdays.length ||
      !weekdays.every(day => Number.isInteger(day) && day >= 0 && day <= 6) ||
      ![openMinute, closeMinute, durationMinutes, horizonDays].every(Number.isInteger) ||
      openMinute < 0 || closeMinute > 1440 || durationMinutes < 5 ||
      openMinute + durationMinutes > closeMinute || horizonDays < 1 || horizonDays > 31) {
    throw new TypeError('Invalid weekly availability.');
  }
  return { timeZone, weekdays, openMinute, closeMinute, durationMinutes, horizonDays };
}

export function candidateSlots(schedule, now) {
  const asWallTime = localClock(schedule.timeZone);
  const localToday = Math.floor(asWallTime(now) / DAY) * DAY;
  const starts = [];
  for (let day = 0; day < schedule.horizonDays; day++) {
    const midnight = localToday + day * DAY;
    if (!schedule.weekdays.includes(new Date(midnight).getUTCDay())) continue;

    // Sample the offsets on both sides of a transition, then verify every
    // candidate against the original wall time. A fold keeps both instants.
    const offsets = new Set([-36, -12, 0, 12, 24, 36, 48].map(hour => {
      const sample = midnight + hour * 60 * MINUTE;
      return asWallTime(sample) - sample;
    }));
    for (let minute = schedule.openMinute;
         minute + schedule.durationMinutes <= schedule.closeMinute;
         minute += schedule.durationMinutes) {
      const wall = midnight + minute * MINUTE;
      for (const offset of offsets) {
        const start = wall - offset;
        if (start > now && asWallTime(start) === wall) starts.push(start);
      }
    }
  }
  return starts.sort((first, second) => first - second);
}

function publicBooking(row) {
  return {
    reference: row.reference, start: row.start_ms, end: row.end_ms,
    status: row.status, revision: row.revision,
  };
}

export function createBookingStore({ databasePath, schedule, now = Date.now }) {
  const configuredSchedule = getSchedule(schedule);
  const database = new DatabaseSync(databasePath);
  try {
    database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS schedule (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        config TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS bookings (
        reference TEXT PRIMARY KEY NOT NULL,
        secret_hash BLOB NOT NULL CHECK (length(secret_hash) = 32),
        original_start_ms INTEGER NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
        status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled')),
        revision INTEGER NOT NULL CHECK (revision >= 1)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS bookings_active_intervals
        ON bookings(start_ms, end_ms) WHERE status = 'confirmed';
    `);
    database.prepare(`
      INSERT INTO schedule VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET config = excluded.config
    `).run(JSON.stringify(configuredSchedule));
  } catch (error) {
    database.close();
    throw error;
  }
  const readSchedule = database.prepare('SELECT config FROM schedule WHERE id = 1');
  const get = database.prepare('SELECT * FROM bookings WHERE reference = ?');
  const conflict = database.prepare(`
    SELECT 1 FROM bookings
    WHERE status = 'confirmed' AND start_ms < ? AND end_ms > ? AND reference <> ?
    LIMIT 1
  `);
  const insert = database.prepare(`
    INSERT INTO bookings VALUES (?, ?, ?, ?, ?, 'confirmed', 1)
  `);
  const move = database.prepare(`
    UPDATE bookings SET start_ms = ?, end_ms = ?, revision = revision + 1
    WHERE reference = ?
  `);
  const cancel = database.prepare(`
    UPDATE bookings SET status = 'cancelled', revision = revision + 1 WHERE reference = ?
  `);

  function transaction(operation) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      database.exec('COMMIT');
      return result;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  function authenticate(reference, secret) {
    const row = REFERENCE.test(reference) ? get.get(reference) : undefined;
    const valid = typeof secret === 'string' && SECRET.test(secret);
    const matches = timingSafeEqual(valid ? digest(secret) : dummyDigest, row?.secret_hash ?? dummyDigest);
    if (!row || !valid || !matches) throw new BookingError(404, 'Booking unavailable.');
    return row;
  }

  function nextEnd(start, except = '') {
    const activeSchedule = JSON.parse(readSchedule.get().config);
    if (!Number.isSafeInteger(start) || !candidateSlots(activeSchedule, now()).includes(start)) {
      throw new BookingError(409, 'This time is no longer available. Refresh and choose another time.');
    }
    const end = start + activeSchedule.durationMinutes * MINUTE;
    if (conflict.get(end, start, except)) {
      throw new BookingError(409, 'This time is no longer available. Refresh and choose another time.');
    }
    return end;
  }

  function checkRevision(row, revision) {
    if (row.revision !== revision || row.status !== 'confirmed') {
      throw new BookingError(409, 'This booking has changed. Reload it to continue.');
    }
    if (row.start_ms <= now()) throw new BookingError(409, 'This booking has already started.');
  }

  return {
    availability() {
      const activeSchedule = JSON.parse(readSchedule.get().config);
      const { timeZone, durationMinutes } = activeSchedule;
      const slots = candidateSlots(activeSchedule, now())
        .map(start => ({ start, end: start + durationMinutes * MINUTE }))
        .filter(({ start, end }) => !conflict.get(end, start, ''));
      return { timeZone, durationMinutes, slots };
    },
    create({ reference, secret, start }) {
      if (typeof reference !== 'string' || !REFERENCE.test(reference) ||
          typeof secret !== 'string' || !SECRET.test(secret) || !Number.isSafeInteger(start)) {
        throw new BookingError(400, 'Invalid booking details.');
      }
      return transaction(() => {
        if (get.get(reference)) {
          const existing = authenticate(reference, secret);
          if (existing.original_start_ms !== start) throw new BookingError(409, 'Booking reference already in use.');
          return publicBooking(existing);
        }
        const end = nextEnd(start);
        insert.run(reference, digest(secret), start, start, end);
        return publicBooking(get.get(reference));
      });
    },
    get(reference, secret) {
      return publicBooking(authenticate(reference, secret));
    },
    reschedule(reference, secret, { start, revision }) {
      return transaction(() => {
        const row = authenticate(reference, secret);
        checkRevision(row, revision);
        if (start === row.start_ms) return publicBooking(row);
        move.run(start, nextEnd(start, reference), reference);
        return publicBooking(get.get(reference));
      });
    },
    cancel(reference, secret, { revision }) {
      return transaction(() => {
        const row = authenticate(reference, secret);
        if (row.status === 'cancelled') return publicBooking(row);
        checkRevision(row, revision);
        cancel.run(reference);
        return publicBooking(get.get(reference));
      });
    },
    close() {
      database.close();
    },
  };
}
