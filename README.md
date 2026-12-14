# Booking Starter

A local example of a single-host appointment scheduler. Choose a slot, save the management code, then use that code to look up, move or cancel the appointment.

## Run locally

1. Install Node.js 22.13 or later with the built-in SQLite module enabled.
2. From this directory, run `npm start` or `node server.mjs`.
3. Open [http://127.0.0.1:3145](http://127.0.0.1:3145). Set `PORT` before starting if that port is in use.
4. Run `npm test` or `node --test` for the automated checks.

There are no packages to install. The server binds to loopback. Startup creates a local SQLite database under `data/`, which is excluded from Git along with environment files.

## Sample availability

Edit `schedule.mjs` and restart to change the host time zone, opening and closing minutes, weekdays, slot length or booking window. Sunday is weekday 0. Start times follow the host's local clock and the browser presents them with the guest's selected time zone and UTC offset. Duration is elapsed time. The server skips nonexistent local start times in a forward clock change and distinguishes the two occurrences of a repeated local time.

A restart loads the configured schedule into the database and preserves existing appointments. A booking takes its interval at confirmation. Always use one consistent schedule across processes that share a database.

## Booking and management

1. Select the time zone, date and available start time. Review the interval and confirm the appointment.
2. Save the private booking code. It contains a booking reference and a management secret. The server stores only a hash of the secret. The browser keeps it in memory for the current page and offers an explicit Copy code action.
3. To reschedule, look up the booking, select **Reschedule**, pick a different time and verify the current and proposed intervals before confirming.
4. To cancel, select **Cancel booking** and confirm. Cancellation frees the interval and the record stays available under the same code. A second cancellation request returns the existing result.

## API

The start and end values are UTC Unix time in milliseconds. Use a UUID v4 reference and a uniformly random 32-byte secret encoded as 64 lowercase hexadecimal characters. For management calls, pass the secret in the `Authorization: Bearer` header and the reference in the path. Write requests use JSON.

| Method and path | Request fields | Result |
|---|---|---|
| `GET /api/availability` | None | Host time zone, duration and open intervals |
| `POST /api/bookings` | `reference`, `secret`, `start` | Confirmed booking. Repeating the original request with the same code returns the existing record. |
| `GET /api/bookings/:reference` | Management secret | Current booking |
| `POST /api/bookings/:reference/reschedule` | Management secret, `start`, `revision` | Updated booking |
| `POST /api/bookings/:reference/cancel` | Management secret, `revision` | Cancelled booking |

When a selected time becomes unavailable or an appointment changes, the server returns HTTP 409. Refresh availability or look up the current booking before trying again. An appointment and its revisions never become accessible without its own management secret.

The demo has one host and requires no provider accounts, credentials or attendee information. Before adapting it to an internet-facing service, add HTTPS, abuse protection, and deployment-specific storage and backup controls. The included server is configured for use on the same machine as the browser.

## Contribute and reuse

See [Contributing](CONTRIBUTING.md) for how to report bugs or propose changes. The project is distributed under the [MIT License](LICENSE).
