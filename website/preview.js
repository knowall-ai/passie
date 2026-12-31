// This illustration never reads user input or generates a real approval.
const request = document.querySelector('#request');
const result = document.querySelector('#result');
const outcome = document.querySelector('#outcome');
const approve = document.querySelector('#approve');
const decline = document.querySelector('#decline');

function showResult(approved) {
  request.hidden = true;
  result.hidden = false;
  outcome.textContent = approved ? 'Demo approved' : 'Demo declined';
  document.querySelector('#symbol').setAttribute('href', approved ? '#check' : '#cross');
  outcome.focus({ preventScroll: true });
}

approve.addEventListener('click', () => showResult(true));
decline.addEventListener('click', () => showResult(false));
document.querySelector('#reset').addEventListener('click', () => {
  result.hidden = true;
  request.hidden = false;
  approve.focus({ preventScroll: true });
});
