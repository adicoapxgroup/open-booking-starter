# Testing calendar imports and revisions

Booking Starter exports an `.ics` file for the current state of an appointment. The event identifier stays the same and booking changes advance the iCalendar sequence. Exporting the same booking state again preserves the sequence. A calendar app decides how to handle a second manual import and how to display a cancelled event.

## Generate a sample booking, move and cancellation

From a checkout, run `node examples/calendar-revisions.mjs calendar-import-trial`. The command creates a new directory and writes three files for a fictional appointment. Each run has its own event identifier. No account or attendee details are required.

| File | Expected event time in UTC | Sequence | Status |
| --- | --- | --- | --- |
| `01-booked.ics` | 8 April 2026 at 09:00 | 0 | `CONFIRMED` |
| `02-moved.ics` | 8 April 2026 at 10:00 | 1 | `CONFIRMED` |
| `03-cancelled.ics` | 8 April 2026 at 10:00 | 2 | `CANCELLED` |

## Check one calendar client

1. Create a disposable local calendar in your client and select it for each import. Use a calendar with no account sync or sharing.
2. Open 8 April 2026 in the client. Set the display time zone to UTC or convert the times in the table to the client's display time zone. Import the files in order. After the first, look for the 09:00 UTC event. After the second, check for the 10:00 UTC event, the original event and any duplicates. After the third, check whether the event is removed, marked cancelled or still appears confirmed.
3. Record the client name and version, operating system, time zone and what you saw after each import. Clear the disposable calendar once you have recorded the results.

The three exports passed a parse check with ICAL.js 2.2.1, including the shared identifier, event times, timestamps, revision numbers and statuses. This establishes what is in the files. Report the behavior of your calendar client separately in the [calendar compatibility issue](https://github.com/adicoapxgroup/open-booking-starter/issues/4). If a manual import leaves an old entry behind in normal use, check the appointment in Booking Starter and remove the old calendar copy before relying on your calendar.
