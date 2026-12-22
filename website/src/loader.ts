/** Keeps the loader up until the name is knocked straight and the page is ready, then lifts it. */
const LONGEST = 5000;
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Every animation in the loader that has an end (the idle tapping has none). */
const played = (loader: HTMLElement) =>
  Promise.all(
    loader
      .getAnimations({ subtree: true })
      .filter((a) => a instanceof CSSAnimation && a.animationName !== 'give-up')
      .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
      .map((a) => a.finished),
  );

export async function liftLoader(ready: Promise<unknown>, still: boolean): Promise<void> {
  const root = document.documentElement;
  const loader = document.getElementById('loader');
  if (!loader || !root.classList.contains('loading')) return;

  // A click or a key lets an impatient reader straight in.
  let skipped = false;
  const impatient = new Promise<void>((resolve) => {
    const skip = () => {
      skipped = true;
      resolve();
    };
    loader.addEventListener('click', skip, { once: true });
    addEventListener('keydown', skip, { once: true });
  });
  const slow = wait(Math.max(0, LONGEST - performance.now()));
  const finished = Promise.all([
    still ? wait(1200) : played(loader),
    Promise.race([ready, slow]),
  ]);
  await Promise.race([impatient, finished]).catch(() => undefined);

  loader.classList.add('done');
  if (!still) {
    await wait(skipped ? 100 : 560);
    loader.querySelector('.words')?.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 150,
      fill: 'forwards',
    });
    loader.style.background = 'none';
    // The stripes go up like shutters. Each letter is cut away over its twin on the page.
    const shutters = [...loader.querySelectorAll('.bar')].map((bar, i) =>
      bar.animate(
        [
          { clipPath: 'inset(0 -60vw 0 -60vw)' },
          { clipPath: 'inset(0 -60vw 100% -60vw)' },
        ],
        {
          duration: 520,
          delay: i * 45,
          easing: 'cubic-bezier(0.7, 0, 0.2, 1)',
          fill: 'both',
        },
      ),
    );
    await Promise.all(shutters.map((s) => s.finished)).catch(() => undefined);
  }
  root.classList.remove('loading');
  loader.remove();
}
