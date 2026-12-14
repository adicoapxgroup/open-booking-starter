import { randomBytes, randomUUID } from 'node:crypto';
import { createBookingStore } from 'open-booking-starter';
import { appointmentCalendar } from 'open-booking-starter/calendar';

const store = createBookingStore({
  databasePath: ':memory:',
  now: () => Date.parse('2026-04-08T08:00:00Z'),
  schedule: {
    timeZone: 'UTC', weekdays: [3], openMinute: 540, closeMinute: 720,
    durationMinutes: 30, horizonDays: 1, minimumNoticeMinutes: 30,
  },
});

try {
  const [slot] = store.availability().slots;
  const credentials = { reference: randomUUID(), secret: randomBytes(32).toString('hex') };
  store.create({ ...credentials, start: slot.start });
  const booking = store.get(credentials.reference, credentials.secret);
  process.stdout.write(appointmentCalendar(booking));
} finally {
  store.close();
}
