import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BookingError, createBookingStore } from './booking.mjs';
import { appointmentCalendar } from './calendar.mjs';
import schedule from './schedule.mjs';

const resources = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);
const managementPath = /^\/api\/bookings\/([0-9a-f-]{36})(?:\/(reschedule|cancel|calendar))?$/;
const maxBody = 1024;
const securityHeaders = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

function send(response, status, value, type = 'application/json; charset=utf-8', headers = {}) {
  const body = type.startsWith('application/json') ? JSON.stringify(value) : value;
  response.writeHead(status, { ...securityHeaders, 'Content-Type': type, ...headers });
  response.end(body);
}

function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    return Promise.reject(new BookingError(415, 'Use an application/json request.'));
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', chunk => {
      size += chunk.length;
      if (size <= maxBody) chunks.push(chunk);
      if (size > maxBody) reject(new BookingError(413, 'Request is too large.'));
    });
    request.on('error', reject);
    request.on('end', () => {
      if (size > maxBody) return;
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError();
        resolve(value);
      } catch {
        reject(new BookingError(400, 'Invalid JSON request.'));
      }
    });
  });
}

function managementSecret(request) {
  return /^Bearer ([0-9a-f]{64})$/.exec(request.headers.authorization ?? '')?.[1];
}

export function createBookingServer({ databasePath, hostSchedule = schedule, now } = {}) {
  const files = new Map(Array.from(resources, ([route, [file, type]]) => [
    route, [readFileSync(new URL(`./public/${file}`, import.meta.url)), type],
  ]));
  const store = createBookingStore({ databasePath, schedule: hostSchedule, now });
  const server = createServer({ headersTimeout: 10_000, requestTimeout: 15_000 }, async (request, response) => {
    try {
      const port = server.address().port;
      const host = request.headers.host;
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
        throw new BookingError(403, 'Use the local address printed at startup.');
      }
      if (request.headers.origin && request.headers.origin !== `http://${host}`) {
        throw new BookingError(403, 'Use the booking page on this server.');
      }
      const { method, url } = request;
      if (method === 'GET' && files.has(url)) {
        const [bytes, type] = files.get(url);
        return send(response, 200, bytes, type);
      }
      if (method === 'GET' && url === '/api/availability') return send(response, 200, store.availability());
      if (method === 'POST' && url === '/api/bookings') return send(response, 201, store.create(await readJson(request)));

      const match = managementPath.exec(url);
      if (match) {
        const [, reference, action] = match;
        const secret = managementSecret(request);
        if (method === 'GET' && !action) return send(response, 200, store.get(reference, secret));
        if (method === 'GET' && action === 'calendar') {
          return send(response, 200, appointmentCalendar(store.get(reference, secret)), 'text/calendar; charset=utf-8',
            { 'Content-Disposition': 'attachment; filename="appointment.ics"' });
        }
        if (method === 'POST' && (action === 'cancel' || action === 'reschedule')) {
          store.get(reference, secret);
          const details = await readJson(request);
          const booking = action === 'cancel' ?
            store.cancel(reference, secret, details) : store.reschedule(reference, secret, details);
          return send(response, 200, booking);
        }
      }
      throw new BookingError(404, 'Page unavailable.');
    } catch (error) {
      if (error instanceof BookingError) return send(response, error.status, { error: error.message });
      if (!response.destroyed) send(response, 500, { error: 'The booking service could not complete this request.' });
      console.error('Booking service request failed.');
    }
  });
  server.once('close', () => store.close());
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 3145);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be between 1024 and 65535.');
  const dataDirectory = fileURLToPath(new URL('./data/', import.meta.url));
  process.umask(0o077);
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const server = createBookingServer({ databasePath: join(dataDirectory, 'bookings.sqlite') });
  server.listen(port, '127.0.0.1', () => console.log(`Booking Starter is running at http://127.0.0.1:${port}`));
}
