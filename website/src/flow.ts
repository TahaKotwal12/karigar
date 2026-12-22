/** The flow chart: draws the arrows between the boxes and sends a brass seal along them. */
type Lane = 'ask' | 'act' | 'pipe';
/** next: to the box after it. over/under: a loop back. drop: down to the row below. fork: from "You ask" to a mode. */
type Kind = 'next' | 'over' | 'under' | 'drop' | 'fork';
interface Wire {
  from: string;
  to: string;
  kind: Kind;
  label?: string;
  /** How far a loop swings out, in pixels. */
  out?: number;
}

const chain = (...ids: string[]): Wire[] =>
  ids.slice(1).map((to, i) => ({ from: ids[i] ?? '', to, kind: 'next' }));

const WIRES: Wire[] = [
  { from: 'start', to: 'ask', kind: 'fork' },
  { from: 'start', to: 'act', kind: 'fork' },
  { from: 'start', to: 'pipe', kind: 'fork' },
  ...chain('ask', 'ask1', 'ask2'),
  ...chain('act', 'act1', 'act2', 'act3', 'act4', 'act5'),
  ...chain('pipe', 'plan', 'gate', 'arch', 'test', 'dev', 'run', 'rev'),
  { from: 'rev', to: 'all', kind: 'drop' },
  ...chain('all', 'verdict', 'keep'),
  { from: 'run', to: 'dev', kind: 'over', label: 'no pass', out: 24 },
  { from: 'rev', to: 'arch', kind: 'over', label: 'next job', out: 54 },
  { from: 'rev', to: 'dev', kind: 'under', label: 'fix this', out: 30 },
];

/** The trip the seal takes in each mode: the box it reaches, and what is said there. */
const TRIPS: Record<Lane, [string, string][]> = {
  ask: [
    ['ask', 'Ask is for questions.'],
    ['ask1', 'The AI reads your code. It has no way to change it.'],
    ['ask2', 'You get an answer. Your files are exactly as they were.'],
  ],
  act: [
    ['act', 'Act is for a quick change.'],
    ['act1', 'One AI helper writes the edit.'],
    ['act2', 'Karigar shows you the edit, and which other code uses it.'],
    ['act3', 'It waits for your yes, unless you told it not to ask.'],
    ['act4', 'You said yes. It saves a restore point, then edits the file.'],
    ['act5', 'Don’t like it? Undo.'],
  ],
  pipe: [
    ['pipe', 'Pipeline is for work that has to be right.'],
    ['plan', 'The Planner cuts your request into small jobs.'],
    ['gate', 'You read the plan. Nothing is written until you approve.'],
    ['arch', 'First job. The Architect designs it.'],
    ['test', 'The Tester writes the tests before any code exists.'],
    ['dev', 'The Developer builds it.'],
    ['run', 'Karigar runs the tests itself. This time, one fails.'],
    ['dev', 'Back it goes. The Developer sees what broke and tries again.'],
    ['run', 'Tests again. Now they pass.'],
    ['rev', 'The Reviewer reads the change and approves it.'],
    ['arch', 'Next job, same steps.'],
    ['test', 'Tests first, every time.'],
    ['dev', 'Then the code.'],
    ['run', 'Then the real test run.'],
    ['rev', 'Then the review. That was the last job.'],
    ['all', 'Every test in the project runs once more.'],
    [
      'verdict',
      'Karigar works out the verdict from the results, not from what an AI says.',
    ],
    ['keep', 'You keep the work, or put everything back.'],
  ],
};

const SVG = 'http://www.w3.org/2000/svg';
const byId = (id: string) => document.getElementById(id);

export function startFlow(still: boolean, phone: () => boolean): void {
  const chart = byId('chart');
  const svg = byId('wires');
  const say = byId('say');
  if (!chart || !svg || !say) return;

  const paths = new Map<string, SVGPathElement>();
  const make = <K extends 'path' | 'text'>(
    tag: K,
    attributes: Record<string, string>,
  ) => {
    const el = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
    svg.append(el);
    return el;
  };
  let token: SVGPathElement | undefined;

  function box(id: string) {
    // Offsets, not getBoundingClientRect: a box that is lit is scaled up for a moment.
    const el = byId(`n-${id}`) as HTMLElement;
    let x = 0;
    let y = 0;
    for (
      let at: HTMLElement | null = el;
      at && at !== chart;
      at = at.offsetParent as HTMLElement | null
    ) {
      x += at.offsetLeft;
      y += at.offsetTop;
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    return {
      left: x,
      top: y,
      right: x + w,
      bottom: y + h,
      midX: x + w / 2,
      midY: y + h / 2,
      w,
    };
  }

  /** The line for a wire, and the direction its arrow points at the end. */
  function route({ from, to, kind, out = 0 }: Wire): {
    d: string;
    x: number;
    y: number;
    turn: number;
  } {
    const a = box(from);
    const b = box(to);
    const gap = 5;
    if (kind === 'fork') {
      const x = 12;
      const end = b.left - gap;
      return { d: `M${x} ${a.bottom}V${b.midY}H${end}`, x: end, y: b.midY, turn: 0 };
    }
    if (phone()) {
      if (kind === 'over' || kind === 'under') {
        const side = Math.max(a.right, b.right) + out * 0.8 - (out < 28 ? 7 : 0);
        const y = b.midY + (kind === 'under' ? 14 : -8);
        const end = b.right + gap;
        return {
          d: `M${a.right} ${a.midY + (out > 50 ? 12 : -6)}H${side}V${y}H${end}`,
          x: end,
          y,
          turn: 180,
        };
      }
      const x = kind === 'next' && a.w < 200 ? b.left + 20 : b.midX;
      const end = b.top - gap;
      return { d: `M${x} ${a.bottom}V${end}`, x, y: end, turn: 90 };
    }
    if (kind === 'over' || kind === 'under') {
      const up = kind === 'over' ? -1 : 1;
      const level = kind === 'over' ? a.top : Math.max(a.bottom, b.bottom);
      const start = kind === 'over' ? a.top : a.bottom;
      const end = (kind === 'over' ? b.top : b.bottom) + up * gap;
      const x1 = a.midX - a.w * 0.18;
      const x2 = b.midX + (kind === 'under' ? 0 : b.w * 0.18);
      return {
        d: `M${x1} ${start}V${level + up * out}H${x2}V${end}`,
        x: x2,
        y: end,
        turn: up < 0 ? 90 : -90,
      };
    }
    if (kind === 'drop') {
      const x = a.midX + a.w * 0.22;
      const end = b.top - gap;
      return { d: `M${x} ${a.bottom}V${end}`, x, y: end, turn: 90 };
    }
    const forward = b.left > a.left;
    // A mode name is not a box: its line runs level with the name.
    const level = a.midY;
    const start = forward ? a.right : a.left;
    const end = forward ? b.left - gap : b.right + gap;
    return { d: `M${start} ${level}H${end}`, x: end, y: level, turn: forward ? 0 : 180 };
  }

  function draw(): void {
    svg?.replaceChildren();
    paths.clear();
    for (const wire of WIRES) {
      const { d, x, y, turn } = route(wire);
      const back = wire.kind === 'over' || wire.kind === 'under' ? 'back' : 'line';
      paths.set(`${wire.from}>${wire.to}`, make('path', { d, class: back }));
      make('path', {
        d: 'M3 0L-9 -6.5V6.5Z',
        class: `tip ${back}`,
        transform: `translate(${x} ${y}) rotate(${turn})`,
      });
      if (wire.label && !phone()) {
        const a = box(wire.from);
        const b = box(wire.to);
        const over = wire.kind === 'over';
        make('text', {
          x: String((a.midX + b.midX) / 2),
          y: String(
            over
              ? a.top - (wire.out ?? 0) + 6
              : Math.max(a.bottom, b.bottom) + (wire.out ?? 0) + 6,
          ),
        }).textContent = wire.label;
      }
    }
    // The seal: the same eight-petal flower the workshop makes.
    const petals = Array.from({ length: 96 }, (_, i) => {
      const angle = (i / 96) * Math.PI * 2;
      const r = 19 * (0.84 + 0.2 * Math.pow(Math.abs(Math.cos(angle * 4)), 0.7));
      return `${(Math.cos(angle) * r).toFixed(1)} ${(Math.sin(angle) * r).toFixed(1)}`;
    });
    token = make('path', { d: `M${petals.join('L')}Z`, class: 'token' });
  }

  /* ---------- The trip ---------- */
  const names = [...chart.querySelectorAll<HTMLButtonElement>('.lane-name')];
  let trip = 0;
  const light = (id?: string) => {
    chart.querySelectorAll('.lit').forEach((el) => el.classList.remove('lit'));
    if (id) byId(`n-${id}`)?.classList.add('lit');
  };
  const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

  /** Moves the seal along one wire. Stops quietly if another trip has begun. */
  const slide = (key: string, mine: number) =>
    new Promise<void>((done) => {
      const began = performance.now();
      const step = (now: number) => {
        // Looked up each time: a resize redraws every line.
        const path = paths.get(key);
        if (!path || !token || mine !== trip) return done();
        const length = path.getTotalLength();
        const time = Math.min(900, 260 + length * 1.3);
        const t = Math.min(1, Math.max(0, (now - began) / time));
        const eased = t * t * (3 - 2 * t);
        const { x, y } = path.getPointAtLength(length * eased);
        token.style.opacity = '1';
        token.setAttribute('transform', `translate(${x} ${y}) rotate(${eased * 180})`);
        if (t < 1) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });

  async function follow(lane: Lane): Promise<void> {
    const mine = ++trip;
    names.forEach((name) =>
      name.setAttribute('aria-pressed', String(name.dataset.lane === lane)),
    );
    let from = 'start';
    for (const [to, words] of TRIPS[lane]) {
      if (!still) {
        light();
        await slide(`${from}>${to}`, mine);
      }
      if (mine !== trip || !say) return;
      light(to);
      say.textContent = words;
      if (token) token.style.opacity = '0';
      await wait(still ? 2600 : 900 + words.length * 26);
      if (mine !== trip) return;
      from = to;
    }
    light();
    names.forEach((name) => name.setAttribute('aria-pressed', 'false'));
    if (say) say.textContent = 'Pick Ask, Act or Pipeline to follow it again.';
  }

  names.forEach((name) =>
    name.addEventListener('click', () => {
      const { lane } = name.dataset;
      if (lane === 'ask' || lane === 'act' || lane === 'pipe') void follow(lane);
    }),
  );
  draw();
  new ResizeObserver(draw).observe(chart);
  document.fonts.addEventListener('loadingdone', draw); // The names change width when the font arrives.

  if (still) return;
  const seen = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting || phone()) return;
      seen.disconnect();
      if (trip === 0) void follow('pipe');
    },
    { rootMargin: '-45% 0px -45% 0px' },
  );
  seen.observe(chart);
}
