const slots = ['Tuesday, 10:00–10:30', 'Tuesday, 14:00–14:30', 'Wednesday, 11:00–11:30'];
const slot = document.querySelector('#slot');
const confirm = document.querySelector('#confirm');
const booking = document.querySelector('#booking');
const move = document.querySelector('#move');
const cancel = document.querySelector('#cancel');
const reset = document.querySelector('#reset');
let reserved;
let editing = false;
let message = 'No booking yet.';

function render() {
  const choosing = !reserved || editing;
  slot.replaceChildren(...slots.filter(value => value !== reserved).map(value => new Option(value, value)));
  slot.disabled = confirm.disabled = !choosing;
  confirm.textContent = editing ? 'Confirm new time' : 'Confirm booking';
  move.disabled = !reserved || editing;
  cancel.disabled = !reserved;
  booking.textContent = message;
}

confirm.addEventListener('click', () => {
  reserved = slot.value;
  message = `${editing ? 'Moved to' : 'Confirmed for'} ${reserved} UTC.`;
  editing = false;
  render();
  move.focus();
});

move.addEventListener('click', () => {
  editing = true;
  message = `Current time is ${reserved} UTC. Choose a new time.`;
  render();
  slot.focus();
});

cancel.addEventListener('click', () => {
  message = `Cancelled ${reserved} UTC. Its time is available again.`;
  reserved = undefined;
  editing = false;
  render();
  slot.focus();
});

reset.addEventListener('click', () => {
  reserved = undefined;
  editing = false;
  message = 'No booking yet.';
  render();
  slot.focus();
});

render();
