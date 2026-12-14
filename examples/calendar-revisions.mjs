import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBookingStore } from '../booking.mjs';
import { appointmentCalendar } from '../calendar.mjs';

const [outputDirectory, ...extraArguments] = process.argv.slice(2);
if (!outputDirectory || extraArguments.length) {
  console.error('Usage: node examples/calendar-revisions.mjs NEW_OUTPUT_DIRECTORY');
  process.exitCode = 1;
} else {
  try {
    await writeCalendarRevisions(outputDirectory);
  } catch (error) {
    console.error(`Could not write calendar revisions: ${error.message}`);
    process.exitCode = 1;
  }
}

async function writeCalendarRevisions(directory) {
  let now = Date.parse('2026-04-08T08:00:00Z');
  const store = createBookingStore({
    databasePath: ':memory:',
    now: () => now,
    schedule: {
      timeZone: 'UTC', weekdays: [3], openMinute: 540, closeMinute: 720,
      durationMinutes: 30, horizonDays: 1, minimumNoticeMinutes: 30,
    },
  });
  try {
    const [initialSlot, , movedSlot] = store.availability().slots;
    const reference = randomUUID();
    const secret = randomBytes(32).toString('hex');
    const booked = store.create({ reference, secret, start: initialSlot.start });
    now += 60_000;
    const moved = store.reschedule(reference, secret, { revision: booked.revision, start: movedSlot.start });
    now += 60_000;
    const cancelled = store.cancel(reference, secret, { revision: moved.revision });

    // A fresh directory keeps an earlier run available for comparison.
    await mkdir(directory, { mode: 0o700 });
    for (const [filename, booking] of [
      ['01-booked.ics', booked], ['02-moved.ics', moved], ['03-cancelled.ics', cancelled],
    ]) {
      await writeFile(join(directory, filename), appointmentCalendar(booking), { mode: 0o600, flag: 'wx' });
    }
  } finally {
    store.close();
  }
}
