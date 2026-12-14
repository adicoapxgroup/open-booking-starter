const element = id => document.getElementById(id);
const fields = Object.fromEntries([
  'zone', 'day', 'slots', 'host-details', 'availability-message', 'management-message',
  'booking-review', 'review-title', 'review-times', 'confirm', 'discard', 'retry-create', 'refresh',
  'lookup', 'lookup-code', 'lookup-button', 'current', 'current-title', 'current-details', 'manage-actions',
  'move', 'cancel', 'calendar', 'cancel-review', 'confirm-cancel', 'keep', 'saved-code', 'new-code', 'copy',
].map(id => [id, element(id)]));

let availability;
let booking;
let credentials;
let pendingCreate;
let selection;
let rescheduling = false;
let busy = false;
let groups = new Map();

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zones = new Set([localZone, 'UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])]);
for (const zone of [...zones].sort()) fields.zone.add(new Option(zone.replaceAll('_', ' '), zone));
fields.zone.value = localZone;

function formatter(options) {
  return new Intl.DateTimeFormat(undefined, { timeZone: fields.zone.value, ...options });
}

function interval(slot) {
  const date = formatter({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const time = formatter({ hour: 'numeric', minute: '2-digit', timeZoneName: 'shortOffset' });
  const from = `${date.format(slot.start)}, ${time.format(slot.start)}`;
  const to = date.format(slot.start) === date.format(slot.end)
    ? time.format(slot.end) : `${date.format(slot.end)}, ${time.format(slot.end)}`;
  return `${from} to ${to} (${fields.zone.value.replaceAll('_', ' ')})`;
}

function showMessage(target, message, error = false) {
  fields[target].textContent = message;
  fields[target].dataset.error = String(error);
}

async function request(path, { method = 'GET', details, secret, download = false } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        ...(details ? { 'Content-Type': 'application/json' } : {}),
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
      },
      body: details ? JSON.stringify(details) : undefined,
    });
  } catch {
    throw new Error('Connection interrupted. Try again.');
  }
  if (download && response.ok) return response.blob();
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error);
    error.status = response.status;
    throw error;
  }
  return data;
}

function details(list, entries) {
  list.replaceChildren();
  for (const [label, value] of entries) {
    const term = document.createElement('dt');
    const definition = document.createElement('dd');
    term.textContent = label;
    definition.textContent = value;
    list.append(term, definition);
  }
}

function drawReview() {
  fields['booking-review'].hidden = !selection || Boolean(pendingCreate);
  fields['review-title'].textContent = rescheduling ? 'Review your new time' : 'Review your booking';
  fields.confirm.textContent = rescheduling ? 'Confirm new time' : 'Confirm booking';
  fields.discard.hidden = !rescheduling;
  fields['retry-create'].hidden = !pendingCreate;
  if (selection) details(fields['review-times'], rescheduling
    ? [['Current', interval(booking)], ['Proposed', interval(selection)]]
    : [['Appointment', interval(selection)]]);
}

function drawCurrent() {
  fields.current.hidden = !booking;
  if (!booking) return;
  fields['manage-actions'].hidden = booking.status !== 'confirmed';
  details(fields['current-details'], [
    ['Status', booking.status === 'confirmed' ? 'Confirmed' : 'Cancelled'],
    ['Appointment', interval(booking)],
  ]);
}

function drawSlots() {
  const time = formatter({ hour: 'numeric', minute: '2-digit', timeZoneName: 'shortOffset' });
  const slots = groups.get(fields.day.value) ?? [];
  fields.slots.replaceChildren(...slots.map(slot => {
    const label = document.createElement('label');
    label.className = 'slot';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'slot';
    radio.checked = selection?.start === slot.start;
    radio.disabled = busy;
    radio.addEventListener('change', () => {
      selection = slot;
      drawReview();
    });
    label.append(radio, document.createTextNode(time.format(slot.start)));
    return label;
  }));
}

function drawDates() {
  const previous = fields.day.value;
  const date = formatter({ weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
  groups = new Map();
  for (const slot of availability?.slots ?? []) {
    const key = date.format(slot.start);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(slot);
  }
  fields.day.replaceChildren(...[...groups.keys()].map(label => new Option(label, label)));
  if (groups.has(previous)) fields.day.value = previous;
  if (!groups.get(fields.day.value)?.some(slot => slot.start === selection?.start)) selection = undefined;
  fields.day.disabled = busy || !groups.size;
  drawSlots();
  drawReview();
}

async function refreshAvailability() {
  availability = await request('/api/availability');
  fields['host-details'].textContent = `${availability.durationMinutes} minutes · Host time zone ${availability.timeZone.replaceAll('_', ' ')}`;
  showMessage('availability-message', availability.slots.length ? '' : 'No times available in the current booking window.');
  drawDates();
}

async function act(button, messageTarget, operation) {
  if (busy) return;
  busy = true;
  button.disabled = true;
  fields.zone.disabled = true;
  fields.day.disabled = true;
  fields.slots.querySelectorAll('input').forEach(radio => { radio.disabled = true; });
  showMessage(messageTarget, '');
  try {
    await operation();
  } catch (error) {
    showMessage(messageTarget, error.message, true);
  } finally {
    busy = false;
    button.disabled = false;
    fields.zone.disabled = false;
    fields.day.disabled = !groups.size;
    fields.slots.querySelectorAll('input').forEach(radio => { radio.disabled = false; });
  }
}

function endRescheduling() {
  rescheduling = false;
  selection = undefined;
  drawSlots();
  drawReview();
}

function newCredentials() {
  const entropy = crypto.getRandomValues(new Uint8Array(32));
  const secret = Array.from(entropy, byte => byte.toString(16).padStart(2, '0')).join('');
  return { reference: crypto.randomUUID(), secret };
}

function rememberCode(code) {
  fields['new-code'].value = `${code.reference}.${code.secret}`;
  fields['saved-code'].hidden = false;
}

async function submitPendingCreate() {
  try {
    booking = await request('/api/bookings', { method: 'POST', details: pendingCreate });
  } catch (error) {
    if (error.status >= 400 && error.status < 500) {
      pendingCreate = undefined;
      fields['new-code'].value = '';
      fields['saved-code'].hidden = true;
      drawReview();
      throw error;
    }
    throw new Error('Confirmation is uncertain. Save your code and retry the same appointment.');
  }
  credentials = { reference: pendingCreate.reference, secret: pendingCreate.secret };
  pendingCreate = undefined;
  showMessage('management-message', booking.status === 'confirmed' ? 'Appointment confirmed.' : 'Appointment is cancelled.');
}

async function showConfirmed() {
  endRescheduling();
  fields['cancel-review'].hidden = true;
  drawCurrent();
  fields['current-title'].focus();
  await refreshAvailability();
}

fields.zone.addEventListener('change', () => {
  drawDates();
  drawCurrent();
});
fields.day.addEventListener('change', () => {
  selection = undefined;
  drawSlots();
  drawReview();
});
fields.refresh.addEventListener('click', () => act(fields.refresh, 'availability-message', refreshAvailability));
fields.confirm.addEventListener('click', () => {
  if (!selection) return;
  act(fields.confirm, 'availability-message', async () => {
    if (rescheduling) {
      booking = await request(`/api/bookings/${credentials.reference}/reschedule`, {
        method: 'POST', secret: credentials.secret,
        details: { start: selection.start, revision: booking.revision },
      });
      showMessage('management-message', 'Appointment moved.');
    } else {
      pendingCreate = { ...newCredentials(), start: selection.start };
      rememberCode(pendingCreate);
      drawReview();
      await submitPendingCreate();
    }
    await showConfirmed();
  });
});
fields['retry-create'].addEventListener('click', () =>
  act(fields['retry-create'], 'availability-message', async () => {
    await submitPendingCreate();
    await showConfirmed();
  }));

fields.lookup.addEventListener('submit', event => {
  event.preventDefault();
  act(fields['lookup-button'], 'management-message', async () => {
    const match = /^([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(fields['lookup-code'].value.trim().toLowerCase());
    if (!match) throw new Error('Enter the full booking code.');
    const [, reference, secret] = match;
    const loaded = await request(`/api/bookings/${reference}`, { secret });
    if (pendingCreate?.reference === reference && pendingCreate.secret === secret) {
      pendingCreate = undefined;
    } else if (!pendingCreate && credentials?.reference !== reference) {
      fields['new-code'].value = '';
      fields['saved-code'].hidden = true;
    }
    credentials = { reference, secret };
    booking = loaded;
    fields['lookup-code'].value = '';
    fields['cancel-review'].hidden = true;
    endRescheduling();
    drawCurrent();
    showMessage('management-message', 'Booking loaded.');
  });
});

fields.move.addEventListener('click', () => {
  if (busy) return;
  if (pendingCreate) {
    showMessage('management-message', 'Resolve the pending appointment confirmation first.');
    return;
  }
  fields['cancel-review'].hidden = true;
  rescheduling = true;
  selection = undefined;
  drawSlots();
  drawReview();
  showMessage('availability-message', 'Choose a new time to review the change.');
  fields.day.focus();
});
fields.discard.addEventListener('click', () => {
  if (busy) return;
  endRescheduling();
  showMessage('availability-message', '');
  fields.move.focus();
});
fields.cancel.addEventListener('click', () => {
  if (busy) return;
  endRescheduling();
  fields['cancel-review'].hidden = false;
  fields['confirm-cancel'].focus();
});
fields.keep.addEventListener('click', () => {
  if (busy) return;
  fields['cancel-review'].hidden = true;
  fields.cancel.focus();
});
fields['confirm-cancel'].addEventListener('click', () =>
  act(fields['confirm-cancel'], 'management-message', async () => {
    booking = await request(`/api/bookings/${credentials.reference}/cancel`, {
      method: 'POST', secret: credentials.secret, details: { revision: booking.revision },
    });
    fields['cancel-review'].hidden = true;
    drawCurrent();
    showMessage('management-message', 'Appointment cancelled.');
    try {
      await refreshAvailability();
    } catch (error) {
      showMessage('availability-message', error.message, true);
    }
  }));
fields.calendar.addEventListener('click', () => act(fields.calendar, 'management-message', async () => {
  const file = await request(`/api/bookings/${credentials.reference}/calendar`, {
    secret: credentials.secret, download: true,
  });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'appointment.ics';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
  showMessage('management-message', 'Calendar file downloaded.');
}));
fields.copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(fields['new-code'].value);
    showMessage('management-message', 'Booking code copied.');
  } catch {
    fields['new-code'].select();
    showMessage('management-message', 'Copy the selected code to keep it.');
  }
});

await act(fields.refresh, 'availability-message', refreshAvailability);
