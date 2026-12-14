# Booking Starter

A single-host appointment scheduler with a reusable SQLite core. Choose a slot, save the management code, then use it to look up, move, cancel or export the appointment.

The [browser demo source](docs/) uses fictional slots and runs without a server or account. The local app below runs the same booking lifecycle against SQLite.

The [workshop office-hours example](examples/workshop/) installs the released core and runs a persistent booking workflow from a terminal. Try it in your own setting and [share pilot feedback](PILOT.md). The [calendar import walkthrough](docs/calendar-import.md) provides synthetic booking, move and cancellation files for testing a calendar client.

## Run locally

1. Install Node.js 22.13 or later with the built-in SQLite module enabled.
2. Clone this repository or download the source archive from [Releases](https://github.com/adicoapxgroup/open-booking-starter/releases). In the source directory, run `npm start` or `node server.mjs`.
3. Open [http://127.0.0.1:3145](http://127.0.0.1:3145). Set `PORT` before starting if that port is in use.
4. Run `npm test` or `node --test` for the automated checks.

There are no packages to install. The server binds to loopback. Startup creates a local SQLite database under `data/`, which is excluded from Git along with environment files.

## Sample availability

Edit `schedule.mjs` and restart to change the host time zone, opening and closing minutes, weekdays, slot length or booking window. Sunday is weekday 0. Set `closedDates` to host-local dates such as `['2027-01-01']`, `minimumNoticeMinutes` to the required lead time, and `bufferMinutes` to the gap required between confirmed appointments. The closing date applies to the slot's start date. A slot exactly at the minimum notice or buffer boundary is allowed if its start is still in the future.

Start times follow the host's local clock and the browser presents them with the guest's selected time zone and UTC offset. Duration is elapsed time. The server skips nonexistent local start times in a forward clock change and distinguishes the two occurrences of a repeated local time.

A restart loads the configured schedule into the database and preserves existing appointments. A booking takes its interval at confirmation. Always use one consistent schedule across processes that share a database.

## Booking and management

1. Select the time zone, date and available start time. Review the interval and confirm the appointment.
2. Save the private booking code. It contains a booking reference and a management secret. The server stores only a hash of the secret. The browser keeps it in memory for the current page and offers an explicit Copy code action.
3. To reschedule, look up the booking, select **Reschedule**, pick a different time and verify the current and proposed intervals before confirming.
4. To cancel, select **Cancel booking** and confirm. Cancellation frees the interval and the record stays available under the same code. A second cancellation request returns the existing result.
5. Select **Download calendar file** to export the current appointment as an iCalendar file. Import it into your calendar manually. Exports keep the same event identifier across revisions, but calendar clients decide whether another import updates an earlier copy. Check your calendar entry after a change or cancellation.

## API

The start and end values are UTC Unix time in milliseconds. Use a UUID v4 reference and a uniformly random 32-byte secret encoded as 64 lowercase hexadecimal characters. For management calls, pass the secret in the `Authorization: Bearer` header and the reference in the path. Write requests use JSON.

| Method and path | Request fields | Result |
|---|---|---|
| `GET /api/availability` | None | Host time zone, duration and open intervals |
| `POST /api/bookings` | `reference`, `secret`, `start` | Confirmed booking. Repeating the original request with the same code returns the existing record. |
| `GET /api/bookings/:reference` | Management secret | Current booking |
| `GET /api/bookings/:reference/calendar` | Management secret | Current iCalendar attachment |
| `POST /api/bookings/:reference/reschedule` | Management secret, `start`, `revision` | Updated booking |
| `POST /api/bookings/:reference/cancel` | Management secret, `revision` | Cancelled booking |

When a selected time becomes unavailable or an appointment changes, the server returns HTTP 409. Refresh availability or look up the current booking before trying again. An appointment and its revisions never become accessible without its own management secret.

Booking records include `reference`, `start`, `end`, `status`, `revision` and `updated`. The update timestamp is UTC epoch milliseconds. Calendar export contains a generic appointment title and the booking reference as part of the event identifier.

The demo has one host and requires no provider accounts, credentials or attendee information. Before adapting it to an internet-facing service, add HTTPS, abuse protection, and deployment-specific storage and backup controls. The included server is configured for use on the same machine as the browser.

## Integrate the core

The release package exports `createBookingStore`, `candidateSlots` and `BookingError` from `open-booking-starter`. Import `appointmentCalendar` from `open-booking-starter/calendar`. The core does not start a server. The host app supplies its schedule, SQLite database path, and access controls.

From the source directory, run `npm pack` to create the package archive or download the core archive from [Releases](https://github.com/adicoapxgroup/open-booking-starter/releases). In a separate Node project, run `npm install --ignore-scripts /path/to/open-booking-starter-0.2.1.tgz`. Copy [the consumer example](examples/consumer.mjs) into that project and run it with `node consumer.mjs`. It prints an appointment file generated from a fictional booking. The archive is distributed through GitHub Releases.

## Back up and restore

1. Run `node examples/backup.mjs data/bookings.sqlite ./bookings-backup.sqlite` from the source directory. Use a new destination on a local filesystem that supports hard links. The script creates a consistent SQLite snapshot, including committed changes in the write-ahead log, and refuses to replace an existing destination.
2. Keep the backup private. It contains booking references, times and hashed management secrets. Store the `schedule.mjs` configuration alongside the backup in protected storage.
3. Before upgrading, make a snapshot and record the source version. Version 0.2.0 migrates the 0.1.0 schema on startup. It uses migration time for legacy records' export timestamps. Test a restore in a fresh source directory with the matching configuration before relying on the backup.
4. To restore, stop every process using the intended database. Start from a fresh source directory, create its `data/` folder with private permissions, and copy the snapshot to `data/bookings.sqlite`. Start the matching app release and verify a known booking with its code. Never combine a snapshot with journal files from another database. To roll back a failed upgrade, use the pre-upgrade snapshot with its matching source version.

## Contribute

See [Contributing](CONTRIBUTING.md) for how to report bugs or propose changes, the [Roadmap](ROADMAP.md) for open work, and [Security](SECURITY.md) for reporting security issues. The project is distributed under the [MIT License](LICENSE).
