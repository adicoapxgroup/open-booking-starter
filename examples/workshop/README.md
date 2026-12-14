# Workshop office hours

Run a small set of office hours from one organizer's machine. The example uses an actual released version of Booking Starter and saves appointments in SQLite across restarts. It asks for no attendee names or contact details. The terminal prints new booking codes and may echo codes entered to manage a booking. Use a private terminal without screen sharing or recording.

## Run a trial

1. Install Node.js 22.13 or later. Open this directory in a terminal.
2. Run `npm ci --ignore-scripts` and then `npm start`.
3. Enter `slots` to see the available starts. Edit `schedule.mjs` to change your time zone, office hours or booking rules and then restart.
4. Enter `book` and paste an exact UTC start from the list. Save the private booking code.
5. Enter `quit` and restart to check persistence. Enter `move`, paste the saved code and choose a new time. Enter `cancel`, paste the code again and confirm. Use `slots` to check availability under the current schedule.

The organizer operates the terminal. The example has no public network service. The database lives under `data/` in this directory. Keep it private and use the [backup guide](../../README.md#back-up-and-restore) with the workshop database path if you need a snapshot.

Read the [pilot guide](../../PILOT.md) for what to test and how to report what happened.
