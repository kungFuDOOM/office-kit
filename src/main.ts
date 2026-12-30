import './ui/styles.css';
import { WhipAudio } from './audio/whip';
import { CONFIG } from './config/office';
import { installDebug } from './debug';
import { Game } from './game';
import { Input } from './input/input';
import { TouchControls } from './input/touch';
import { createHistoryLoader } from './laptop/history';
import { createActivityLoader } from './laptop/load';
import { checkAccess, LiveClient, unlock } from './live/client';
import { demoStatus, parseStatusMode } from './live/demo';
import { TaskLedger } from './live/tasks';
import { loadImages } from './render/assets';
import { Renderer } from './render/renderer';
import { loadWhipArt } from './render/whipArt';
import { Progress } from './state/progress';
import { AuthGate } from './ui/authGate';
import { GameUI } from './ui/ui';
import { assetUrl, loadWorld } from './world/loader';
import { staffWorld } from './world/staffing';
import { listAssets } from './world/validate';

const LAPTOP_FRAME = 'assets/laptop/frame.png';
const LAPTOP_BASE = 'assets/laptop/base.png';
const LAPTOP_ICON = 'assets/laptop/icon.png';

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  const root = document.querySelector<HTMLElement>('#ui');
  if (!canvas || !root) throw new Error('The page is missing its game elements.');

  const query = new URLSearchParams(window.location.search);
  const statusMode = parseStatusMode(query.get('statusMode'));
  let game: Game | null = null;
  document.title = CONFIG.officeName;
  const ui = new GameUI(root, {
    onPlay: () => game?.start(),
    onDialogueAdvance: () => game?.advanceDialogue(),
    onToggleDirectory: () => game?.toggleDirectory(),
    onCloseDirectory: () => game?.closeDirectory(),
    onResetProgress: () => game?.resetProgress(),
    onCloseLaptop: () => game?.closeLaptop(),
  }, createActivityLoader(), createHistoryLoader(), { name: CONFIG.officeName, coworkers: CONFIG.coworkers.length });
  ui.setLaptopArt({ frame: assetUrl(LAPTOP_FRAME), base: assetUrl(LAPTOP_BASE), icon: assetUrl(LAPTOP_ICON) });

  const gate = new AuthGate(root, unlock);

  try {
    ui.setLoading(0);
    // The office loads behind the door in the meantime. Without an API there is no door.
    const access = checkAccess().then(async (answer) => {
      if (answer === 'locked') await gate.open();
      return answer;
    });
    const { world: empty, warnings } = await loadWorld();
    const world = staffWorld(empty, CONFIG);
    if (warnings.length > 0) console.warn(`World data warnings:\n${warnings.join('\n')}`);
    ui.applyArt(Object.fromEntries(Object.entries(world.ui).map(([name, path]) => [name, assetUrl(path)])));
    const [images, whipArt] = await Promise.all([
      loadImages(listAssets(world), (path) => assetUrl(path), (f) => ui.setLoading(f)),
      loadWhipArt(undefined, CONFIG.owner.sprite),
    ]);

    const input = new Input();
    const touch = new TouchControls(root, input);
    touch.setVisible(false);
    if (whipArt?.button) touch.setWhipIcon(assetUrl(whipArt.button));
    touch.setLaptopIcon(assetUrl(LAPTOP_ICON));
    input.attach();
    const sound = new WhipAudio();
    sound.listen();

    const renderer = new Renderer(canvas, world, images);
    renderer.setWhipArt(whipArt);
    renderer.setHud(() => ui.hudBoxes());
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    renderer.setReducedMotion(motion.matches);
    motion.addEventListener('change', () => renderer.setReducedMotion(motion.matches));
    const resize = (): void => {
      const box = canvas.getBoundingClientRect();
      renderer.resize(box.width, box.height, window.devicePixelRatio);
    };
    new ResizeObserver(resize).observe(canvas);
    window.addEventListener('resize', resize);
    resize();

    const hasApi = (await access) !== 'missing';
    const live = new LiveClient({
      onStatus: (bots, boosted) => running.applyStatus('live', bots, { boosted }),
      onLocked: () => {
        input.clear();
        void gate.open().then(() => live.start());
      },
    });
    const running = new Game({
      world, renderer, ui, input, touch, progress: new Progress(), sound,
      tasks: new TaskLedger(),
      sendWhip: (botId) => live.whip(botId),
    });
    game = running;
    installDebug(running);
    running.startIn(query.get('map') ?? '');
    if (statusMode) {
      running.applyStatus('local', demoStatus(statusMode), { showcase: statusMode === 'demo-swarm' });
    } else if (hasApi) {
      live.setHidden(document.hidden);
      // Phones differ in which of these they send for a player who comes back from another app.
      const catchUp = (): void => {
        live.setHidden(document.hidden);
        live.refresh();
      };
      document.addEventListener('visibilitychange', catchUp);
      window.addEventListener('focus', catchUp);
      window.addEventListener('pageshow', catchUp);
      live.start();
    }

    for (const name of query.get('react')?.split(',') ?? []) running.previewTask(name);

    let last = performance.now();
    const tick = (now: number): void => {
      // Nobody walks around behind a locked door.
      if (!gate.isOpen) running.frame((now - last) / 1000);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    ui.setReady();
  } catch (error) {
    console.error(error);
    ui.showError(error instanceof Error ? error.message : 'The office could not be opened.');
  }
}

void boot();
