# Contributing to Booking Starter

Booking Starter is a small example for developers building appointment flows with a local database, one host and a weekly schedule.

## Run and test

From the project directory, run `npm test` with Node.js 22.13 or later. Run `npm start` to open the demo on loopback. Keep example bookings synthetic.

## Propose a change

1. For a bug, describe the expected and actual behavior, the Node version, and the browser and time zones involved. Use fictional booking details and omit management codes.
2. For a larger proposal, explain who would use it and how to verify it. Discuss a proposal in an issue before making an architectural change.
3. Keep the pull request focused. Include the test result and, for a UI change, the tested viewport sizes. Add a regression test when a change fixes a reproducible behavior.
4. Changes that affect booking availability, persistence or management must pass the concurrent booking and credential tests.

## Work to start with

1. Improve keyboard navigation and focus feedback in the slot picker. Check that the selected day, time and booking review remain clear throughout a keyboard-only flow.
2. Expand time-zone coverage for date-line changes. Assert the displayed start and end and the exact UTC values.
3. Try the integration example in a fresh project or import synthetic calendar revisions into a calendar client. Report the environment and what happened.

Read the [roadmap](ROADMAP.md) and [open issues](https://github.com/adicoapxgroup/open-booking-starter/issues) before starting.
