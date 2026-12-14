function calendarTime(instant) {
  if (!Number.isSafeInteger(instant)) throw new TypeError('Expected a Unix timestamp in milliseconds.');
  const iso = new Date(instant).toISOString();
  if (iso.length !== 24) throw new RangeError('Calendar dates require a four-digit year.');
  return iso.slice(0, 19).replace(/[-:]/g, '') + 'Z';
}

export function appointmentCalendar(booking) {
  if (typeof booking.reference !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(booking.reference) ||
      !['confirmed', 'cancelled'].includes(booking.status) ||
      !Number.isSafeInteger(booking.revision) || booking.revision < 1 || booking.revision > 2_147_483_648 ||
      booking.start >= booking.end) {
    throw new TypeError('Expected a current booking record.');
  }
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Booking Starter//EN',
    'BEGIN:VEVENT',
    `UID:${booking.reference}@booking-starter`,
    `DTSTAMP:${calendarTime(booking.updated)}`,
    `DTSTART:${calendarTime(booking.start)}`,
    `DTEND:${calendarTime(booking.end)}`,
    `SEQUENCE:${booking.revision - 1}`,
    `STATUS:${booking.status === 'confirmed' ? 'CONFIRMED' : 'CANCELLED'}`,
    'SUMMARY:Appointment',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}
