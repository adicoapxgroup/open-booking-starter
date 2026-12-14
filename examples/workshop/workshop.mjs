import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { BookingError, createBookingStore } from 'open-booking-starter';
import schedule from './schedule.mjs';

const dataDirectory = new URL('./data/', import.meta.url);
process.umask(0o077);
mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
const store = createBookingStore({
  databasePath: fileURLToPath(new URL('workshop.sqlite', dataDirectory)),
  schedule,
});
const terminal = createInterface({ input: stdin, output: stdout, terminal: false, crlfDelay: Infinity });
const lines = terminal[Symbol.asyncIterator]();
const managementCode = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([0-9a-f]{64})$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/;
const local = new Intl.DateTimeFormat('en-GB', {
  timeZone: schedule.timeZone, dateStyle: 'medium', timeStyle: 'short',
});

async function ask(prompt) {
  stdout.write(prompt);
  const { value, done } = await lines.next();
  return done ? undefined : value.trim();
}

function showSlots() {
  const { slots } = store.availability();
  if (!slots.length) {
    console.log('No sessions are available in the current booking window.');
    return;
  }
  for (const { start } of slots) {
    console.log(`${new Date(start).toISOString()}  ${local.format(start)} ${schedule.timeZone}`);
  }
}

async function selectStart() {
  const selected = await ask('Copy the exact UTC start from the list, or press Enter to go back.\n> ');
  if (!selected) return undefined;
  if (!timestamp.test(selected)) throw new BookingError(400, 'Use an exact UTC start from the slot list.');
  const start = Date.parse(selected);
  if (!Number.isFinite(start) || new Date(start).toISOString() !== selected) {
    throw new BookingError(400, 'Use an exact UTC start from the slot list.');
  }
  return start;
}

async function manage(action) {
  const code = await ask('Enter the saved booking code in a private terminal, or press Enter to go back.\n> ');
  if (!code) return;
  const matched = managementCode.exec(code);
  if (!matched) throw new BookingError(400, 'Enter the complete booking code.');
  const [, reference, secret] = matched;
  const booking = store.get(reference, secret);
  console.log(`Current booking is ${booking.status} at ${local.format(booking.start)} ${schedule.timeZone}.`);
  if (booking.status === 'cancelled') return;

  if (action === 'move') {
    showSlots();
    const start = await selectStart();
    if (start === undefined) return;
    const moved = store.reschedule(reference, secret, { start, revision: booking.revision });
    console.log(`Moved to ${local.format(moved.start)} ${schedule.timeZone}.`);
  } else {
    const decision = await ask('Type yes to cancel this booking.\n> ');
    if (decision !== 'yes') return;
    store.cancel(reference, secret, { revision: booking.revision });
    console.log('Booking cancelled. Use slots to see the times available under the current schedule.');
  }
}

try {
  console.log('Workshop office hours');
  for (;;) {
    const action = await ask('\nChoose slots, book, move, cancel, or quit.\n> ');
    if (action === undefined || action === 'quit') break;
    try {
      switch (action) {
        case 'slots':
          showSlots();
          break;
        case 'book': {
          showSlots();
          const start = await selectStart();
          if (start === undefined) break;
          const reference = randomUUID();
          const secret = randomBytes(32).toString('hex');
          const booking = store.create({ reference, secret, start });
          console.log(`Booked for ${local.format(booking.start)} ${schedule.timeZone}.`);
          console.log(`Save this private booking code once: ${reference}.${secret}`);
          break;
        }
        case 'move':
        case 'cancel':
          await manage(action);
          break;
        case '':
          break;
        default:
          console.log('Choose a command from the menu.');
      }
    } catch (error) {
      console.error(error instanceof BookingError ? error.message : 'The workshop could not complete that action.');
    }
  }
} finally {
  terminal.close();
  store.close();
}
