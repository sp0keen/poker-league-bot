'use strict';

const recap = document.querySelector('.recap');
const slides = Array.from(recap.querySelectorAll('.cards > section'));
const navigation = recap.querySelector('[data-navigation]');
const previous = navigation.querySelector('[data-prev]');
const next = navigation.querySelector('[data-next]');
const page = recap.querySelector('[data-page]');
const stage = recap.querySelector('.stage');
const progress = recap.querySelector('[data-progress]');
const share = recap.querySelector('[data-share]');
const hand = recap.querySelector('[data-hand]');
let active = 0;

function revealHand(revealed) {
  const cards = hand.querySelector('.winning-hand');
  cards.hidden = !revealed;
  hand.setAttribute('aria-pressed', String(revealed));
  hand.setAttribute('aria-label', revealed ? 'Победные! Семёрка бубен и двойка треф. Вернуть тузы' : 'Перевернуть тузы');
}

hand?.addEventListener('click', () => revealHand(hand.getAttribute('aria-pressed') !== 'true'));

function drawPlaces(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const places = canvas.dataset.places.split(',').map(Number);
  const maxPlace = Math.max(3, ...places);
  const colors = getComputedStyle(canvas);
  const x = index => 48 + index * (canvas.width - 62) / (places.length - 1);
  const y = place => 20 + (place - 1) * (canvas.height - 40) / (maxPlace - 1);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = '28px system-ui';
  ctx.textBaseline = 'middle';
  for (const place of new Set([1, 3, maxPlace])) {
    ctx.fillStyle = colors.getPropertyValue('--text-2');
    ctx.fillText(String(place), 2, y(place));
    ctx.beginPath();
    ctx.moveTo(46, y(place));
    ctx.lineTo(canvas.width, y(place));
    ctx.strokeStyle = colors.getPropertyValue('--border');
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.beginPath();
  places.forEach((place, index) => ctx[index ? 'lineTo' : 'moveTo'](x(index), y(place)));
  ctx.strokeStyle = colors.getPropertyValue('--accent-2');
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.stroke();
  places.forEach((place, index) => {
    ctx.beginPath();
    ctx.arc(x(index), y(place), place <= 3 ? 5 : 3, 0, 2 * Math.PI);
    ctx.fillStyle = colors.getPropertyValue(place <= 3 ? '--gold' : '--accent-2');
    ctx.fill();
  });
}

function showSlide(index, focus = false) {
  const last = slides.length - 1;
  if (index === 0 && active === last) {
    if (hand) revealHand(false);
    recap.querySelectorAll('details[open]').forEach(details => { details.open = false; });
  }
  stage.classList.toggle('backwards', index < active);
  active = index;
  slides.forEach((slide, position) => {
    slide.hidden = position !== index;
  });
  Array.from(progress.children).forEach((part, position) => part.classList.toggle('seen', position <= index));
  previous.disabled = index === 0;
  previous.hidden = index === 0;
  next.classList.toggle('replay', index === last);
  next.textContent = index === last ? 'Сначала' : index === 0 ? 'Начать' : 'Дальше';
  page.textContent = `${index + 1} / ${slides.length}`;
  const canvas = slides[index].querySelector('canvas');
  if (canvas) drawPlaces(canvas);
  if (focus) {
    slides[index].querySelector('h1, h2').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

previous.addEventListener('click', () => showSlide(active - 1, true));
next.addEventListener('click', () => showSlide((active + 1) % slides.length, true));
document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target.matches('input')) return;
  if (event.key === 'ArrowLeft' && active > 0) {
    event.preventDefault();
    showSlide(active - 1, true);
  }
  if (event.key === 'ArrowRight' && active < slides.length - 1) {
    event.preventDefault();
    showSlide(active + 1, true);
  }
});

let swipeStart;
stage.addEventListener('touchstart', event => {
  swipeStart = event.touches.length === 1 && !event.target.closest('button:not(.hand), input, label, summary')
    ? event.touches[0] : null;
}, { passive: true });

stage.addEventListener('touchend', event => {
  if (!swipeStart) return;
  const end = event.changedTouches[0];
  const dx = end.clientX - swipeStart.clientX;
  const dy = end.clientY - swipeStart.clientY;
  swipeStart = null;
  if (Math.abs(dx) < 48 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
  const index = active + (dx < 0 ? 1 : -1);
  if (index >= 0 && index < slides.length) showSlide(index, true);
}, { passive: true });

share.querySelector('[data-share-button]').addEventListener('click', async () => {
  const url = recap.dataset.publicUrl || window.location.href;
  const status = share.querySelector('[data-share-status]');
  const fallback = share.querySelector('[data-share-fallback]');
  status.textContent = '';
  if (navigator.share && window.location.protocol !== 'file:') {
    try {
      await navigator.share({ title: document.title, url });
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    status.textContent = 'Ссылка скопирована.';
  } catch {
    fallback.hidden = false;
    const input = fallback.querySelector('input');
    input.value = url;
    input.focus();
    input.select();
  }
});

showSlide(0);
navigation.hidden = false;
recap.querySelector('[data-timeline]').hidden = false;
share.hidden = false;
