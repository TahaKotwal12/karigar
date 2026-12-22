import Lenis from 'lenis';
import { startFlow } from './flow';
import { liftLoader } from './loader';
import type { Workshop } from './workshop';

const find = <T extends Element>(selector: string) => document.querySelector<T>(selector);
const all = <T extends HTMLElement>(selector: string) => [
  ...document.querySelectorAll<T>(selector),
];
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Scrolling ---------- */
const lenis = still ? undefined : new Lenis({ anchors: true, lerp: 0.11 });

/* ---------- The name reacts to the hammer ---------- */
const letters = all('.wordmark span');
function ring(): void {
  if (still) return;
  const middle = (letters.length - 1) / 2;
  letters.forEach((letter, i) => {
    const away = Math.abs(i - middle);
    letter.animate(
      [
        { fontStretch: '100%', transform: 'none' },
        {
          fontStretch: '75%',
          transform: `translateY(${3 - away * 0.5}%) scaleY(0.93)`,
          offset: 0.12,
        },
        {
          fontStretch: '112%',
          transform: 'translateY(-2.5%) scaleY(1.03)',
          offset: 0.38,
        },
        { fontStretch: '96%', transform: 'translateY(0.6%)', offset: 0.65 },
        { fontStretch: '100%', transform: 'none' },
      ],
      { duration: 950, delay: away * 45, easing: 'ease-out' },
    );
  });
}

/* ---------- Where the reader is ---------- */
const stations = all('[data-station]');
const inked = all('[data-ink]').filter((el) => !el.classList.contains('nav'));
const nav = find<HTMLElement>('.nav');
const proof = find<HTMLElement>('.proof');
let marks: number[] = [];
const phone = () => innerWidth <= 800;

function measure(): void {
  marks = stations.map((el, i) =>
    // On a phone the words sit at the bottom of each panel, so rest where they are all in view.
    i === 0
      ? 0
      : el.getBoundingClientRect().top +
        scrollY +
        (el.offsetHeight - innerHeight) / (phone() ? 1 : 2),
  );
}

/** 0 at the opening, 1 to 7 when a step is in the middle of the screen. */
function progress(): number {
  const y = scrollY;
  const next = marks.findIndex((mark) => mark > y);
  if (next === -1) return marks.length - 1;
  if (next === 0) return 0;
  const from = marks[next - 1] ?? 0;
  const to = marks[next] ?? 1;
  return next - 1 + (y - from) / (to - from);
}

let lastY = scrollY;
let lastUnder: HTMLElement | undefined;
function paintNav(): void {
  // Out of the way while reading down, back as soon as the reader turns up.
  const moved = scrollY - lastY;
  if (Math.abs(moved) > 4) {
    nav?.classList.toggle(
      'away',
      moved > 0 && scrollY > 200 && !nav.contains(document.activeElement),
    );
    lastY = scrollY;
  }
  const under = inked.find((el) => {
    const box = el.getBoundingClientRect();
    return box.top <= 34 && box.bottom > 34;
  });
  if (!nav || !under?.dataset.ink) return;
  nav.dataset.ink = under.dataset.ink;
  // Past the opening the bar takes the colour of the panel beneath it, so words never collide.
  nav.classList.toggle('solid', scrollY > 200);
  if (under !== lastUnder) {
    lastUnder = under;
    nav.style.setProperty('--under', getComputedStyle(under).backgroundColor);
  }
}

/* ---------- The workshop ---------- */
async function openWorkshop(): Promise<Workshop | undefined> {
  const canvas = find<HTMLCanvasElement>('#workshop');
  if (!canvas) return undefined;
  try {
    const { createWorkshop } = await import('./workshop');
    return createWorkshop(canvas, still, ring);
  } catch {
    canvas.remove(); // No 3D on this device: the page still reads well without it.
    return undefined;
  }
}

const fonts = document.fonts.load("800 100px 'Anek Latin Variable'", 'Karigar');
let workshop: Workshop | undefined;
const ready = fonts
  .catch(() => [])
  .then(openWorkshop)
  .then((made) => {
    workshop = made;
    // Draw once behind the loader, so the first real frame is not a slow one.
    workshop?.render(0);
    measure();
  });
lenis?.stop();
void liftLoader(ready, still)
  .then(() => {
    lenis?.start();
    return ready; // On a slow line the page opens first and the hammer follows.
  })
  .then(() => workshop?.open());
{
  let last = performance.now();
  measure();
  const frame = (now: number) => {
    lenis?.raf(now);
    paintNav();
    if (workshop && proof && proof.getBoundingClientRect().top > 0) {
      const target = progress();
      workshop.p = still
        ? Math.round(target)
        : workshop.p + (target - workshop.p) * (1 - Math.exp((last - now) / 95));
      workshop.render((now - last) / 1000);
    }
    last = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  addEventListener('resize', () => {
    measure();
    workshop?.resize();
  });
  addEventListener('load', measure);
  addEventListener('pointermove', (event) => {
    if (!workshop || still || event.pointerType === 'touch') return;
    workshop.pointer.x = (event.clientX / innerWidth) * 2 - 1;
    workshop.pointer.y = (event.clientY / innerHeight) * 2 - 1;
  });
  find('.hero')?.addEventListener('click', (event) => {
    if (!(event.target as Element).closest('a')) workshop?.strike();
  });
}

/* ---------- The live demo ---------- */
const SOURCE = [
  '// Works out what a trade costs.',
  'export interface Trade {',
  '  amount: number;',
  '  rate: number;',
  '}',
  '',
  '// Used by the report and the orders page.',
  'export function settleTrade({ amount, rate }: Trade) {',
  '  return amount * rate;',
  '}',
];
const code = find<HTMLElement>('#code');
const note = find<HTMLElement>('#demo-note');
const panel = find<HTMLIFrameElement>('#panel');

function showCode(changed: boolean): void {
  code?.replaceChildren(
    ...SOURCE.map((text, i) => {
      const line = document.createElement('span');
      const edited = changed && i === 8;
      line.className = edited ? 'line changed' : 'line';
      line.dataset.n = String(i + 1);
      line.textContent = edited ? '  return amount * rate + 2;' : text;
      return line;
    }),
  );
}
showCode(false);

const NOTES: Record<string, string> = {
  reset: 'Nothing has changed yet. Karigar asks first.',
  approved: 'You approved it, so line 9 changed.',
  rejected: 'You said no, so nothing changed.',
};
addEventListener('message', (event: MessageEvent<unknown>) => {
  if (
    event.source !== panel?.contentWindow ||
    typeof event.data !== 'object' ||
    !event.data
  )
    return;
  const what = 'karigarDemo' in event.data ? String(event.data.karigarDemo) : '';
  if (!(what in NOTES)) return;
  showCode(what === 'approved');
  if (note) note.textContent = NOTES[what] ?? '';
});
const play = () =>
  panel?.contentWindow?.postMessage({ karigarDemo: 'play' }, location.origin);
find('#again')?.addEventListener('click', play);
if (panel) {
  const seen = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      seen.disconnect();
      const ready =
        panel.contentDocument?.readyState === 'complete' &&
        panel.contentDocument.URL !== 'about:blank';
      if (ready) play();
      else panel.addEventListener('load', () => setTimeout(play, 300), { once: true });
    },
    { threshold: 0.35 },
  );
  seen.observe(panel);
}

/* ---------- Three modes ---------- */
const modes = all('.mode');
const openMode = (chosen: HTMLElement) =>
  modes.forEach((mode) => mode.classList.toggle('open', mode === chosen));
modes.forEach((mode) => {
  for (const type of ['pointerenter', 'focus', 'click'])
    mode.addEventListener(type, () => openMode(mode));
});
if (modes[2]) openMode(modes[2]);

/* ---------- The flow chart ---------- */
startFlow(still, phone);

/* ---------- Copy the install line ---------- */
const copy = find<HTMLButtonElement>('#copy');
copy?.addEventListener('click', () => {
  const label = copy.querySelector('span');
  const line = copy.querySelector('code')?.textContent ?? '';
  navigator.clipboard.writeText(line).then(
    () => label && (label.textContent = 'Copied'),
    () => label && (label.textContent = 'Select and copy it'),
  );
});
