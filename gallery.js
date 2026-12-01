const gallery = document.getElementById('collection');
const windowElement = document.getElementById('gallery-window');
const track = document.getElementById('gallery-track');
const featured = document.getElementById('featured-art');
const title = document.getElementById('art-title');
const subtitle = document.getElementById('art-subtitle');
const resetButton = document.getElementById('reset-art');
const motionButton = document.getElementById('gallery-motion');
const motionIcon = motionButton.querySelector('span');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const tokenCount = 24;
const coverAlt = featured.alt;
const coverSource = featured.getAttribute('src');
const thumbnails = [[], []];
let selected = -1;
let manualPlay = !reducedMotion.matches;
let inView = true;
let hovered = false;
let touching = false;
let touchDelay;
let frame = 0;
let lastTime;
let offset = 0;
let cinematicTimer;

function tokenName(id) {
  return `PandaLZero #${String(id).padStart(4, '0')}`;
}

function tokenImage(id) {
  return `collection/panda-${String(id).padStart(2, '0')}.png`;
}

for (const [groupIndex, groupThumbnails] of thumbnails.entries()) {
  const group = document.createElement('div');
  group.className = 'gallery-group';
  for (let index = 0; index < tokenCount; index++) {
    const id = index + 1;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.index = index;
    button.setAttribute('aria-label', `Preview ${tokenName(id)}`);
    button.setAttribute('aria-pressed', 'false');
    if (groupIndex === 1) {
      button.tabIndex = -1;
      button.addEventListener('mousedown', (event) => event.preventDefault());
    }
    button.addEventListener('click', () => select(index, false));
    const image = document.createElement('img');
    image.src = tokenImage(id);
    image.alt = '';
    image.width = 64;
    image.height = 64;
    image.decoding = 'async';
    button.append(image);
    group.append(button);
    groupThumbnails.push(button);
  }
  if (groupIndex === 1) group.setAttribute('aria-hidden', 'true');
  track.append(group);
}

function setSelectedState(index, pressed) {
  if (index < 0) return;
  for (const group of thumbnails) group[index].setAttribute('aria-pressed', String(pressed));
}

function reveal(index, keyboard = false) {
  const start = windowElement.scrollLeft;
  const end = start + windowElement.clientWidth;
  const candidates = keyboard ? [thumbnails[0][index]] : thumbnails.map((group) => group[index]);
  if (candidates.some((button) => button.offsetLeft >= start && button.offsetLeft + button.offsetWidth <= end)) return;
  const target = candidates.reduce((closest, button) => Math.abs(start - button.offsetLeft) < Math.abs(start - closest.offsetLeft) ? button : closest);
  windowElement.scrollLeft = target.offsetLeft - (windowElement.clientWidth - target.offsetWidth) / 2;
  offset = windowElement.scrollLeft;
}

function select(index, scroll = true) {
  featured.classList.add('cinematic-change');
  window.setTimeout(() => featured.classList.remove('cinematic-change'), 700);
  setSelectedState(selected, false);
  selected = index;
  setSelectedState(selected, true);
  resetButton.hidden = index < 0;
  if (index < 0) {
    featured.src = coverSource;
    featured.alt = coverAlt;
    title.textContent = 'PandaLZero';
    subtitle.textContent = 'Collection artwork';
  } else {
    const id = index + 1;
    featured.src = tokenImage(id);
    featured.alt = `Pixel-art panda portrait, ${tokenName(id)}`;
    title.textContent = tokenName(id);
    subtitle.textContent = 'On-chain artwork preview';
    if (scroll) reveal(index);
  }
  featured.classList.toggle('token-art', index >= 0);
}

function selectRelative(direction) {
  const previous = selected < 0 && direction < 0 ? 0 : selected;
  select((previous + direction + tokenCount) % tokenCount);
}

function tick(time) {
  if (lastTime === undefined) lastTime = time;
  if (Math.abs(offset - windowElement.scrollLeft) > 2) offset = windowElement.scrollLeft;
  const loopWidth = track.children[1].offsetLeft;
  if (loopWidth > 0) {
    offset = (offset + Math.min(time - lastTime, 40) * 0.029) % loopWidth;
    windowElement.scrollLeft = offset;
  }
  lastTime = time;
  frame = requestAnimationFrame(tick);
}

function updatePlayback() {
  const shouldScroll = manualPlay && inView && !hovered && !touching && !windowElement.contains(document.activeElement) && !document.hidden;
  if (shouldScroll && !frame) {
    offset = windowElement.scrollLeft;
    frame = requestAnimationFrame(tick);
  } else if (!shouldScroll && frame) {
    cancelAnimationFrame(frame);
    frame = 0;
    lastTime = undefined;
  }
  motionButton.setAttribute('aria-label', manualPlay ? 'Pause the gallery' : 'Play the gallery');
  motionIcon.textContent = manualPlay ? 'Ⅱ' : '▶';
}

document.getElementById('gallery-prev').addEventListener('click', () => selectRelative(-1));
document.getElementById('gallery-next').addEventListener('click', () => selectRelative(1));
motionButton.addEventListener('click', () => { manualPlay = !manualPlay; updatePlayback(); });
resetButton.addEventListener('click', () => { select(-1); document.getElementById('gallery-next').focus(); });
windowElement.addEventListener('mouseenter', () => { hovered = true; updatePlayback(); });
windowElement.addEventListener('mouseleave', () => { hovered = false; updatePlayback(); });
windowElement.addEventListener('touchstart', () => { clearTimeout(touchDelay); touching = true; updatePlayback(); }, { passive: true });
for (const event of ['touchend', 'touchcancel']) {
  windowElement.addEventListener(event, () => {
    touchDelay = setTimeout(() => { touching = false; updatePlayback(); }, 700);
  }, { passive: true });
}
windowElement.addEventListener('focusin', updatePlayback);
windowElement.addEventListener('focusout', () => queueMicrotask(updatePlayback));
windowElement.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const direction = event.key === 'ArrowRight' ? 1 : -1;
  const focused = Number(event.target.dataset.index ?? selected);
  select((focused + direction + tokenCount) % tokenCount, false);
  reveal(selected, true);
  thumbnails[0][selected].focus({ preventScroll: true });
});
document.addEventListener('visibilitychange', updatePlayback);
reducedMotion.addEventListener('change', () => { manualPlay = !reducedMotion.matches; updatePlayback(); });
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; updatePlayback(); }).observe(gallery);
}
gallery.hidden = false;
select(0, false);
updatePlayback();
cinematicTimer = window.setInterval(() => {
  if (!document.hidden) {
    select((selected < 0 ? 0 : selected + 1) % tokenCount);
  }
}, 3000);
