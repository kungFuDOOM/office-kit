import './ui/styles.css';
import { WhipAudio } from './audio/whip';
import { CONFIG } from './config/office';
import { installDebug } from './debug';
import { Game } from './game';
import { Input } from './input/input';
import { TouchControls } from './input/touch';
import { LinksClient } from './links/client';
import { Floors } from './links/floors';
import { createHistoryLoader } from './laptop/history';
import { createActivityLoader } from './laptop/load';
import { checkAccess, checkOwner, LiveClient, unlock } from './live/client';
import { demoStatus, parseStatusMode } from './live/demo';
import { createTaskListLoader, sendOwnerTask } from './live/ownerTasks';
import { TaskLedger } from './live/tasks';
import { loadImages } from './render/assets';
import { Renderer } from './render/renderer';
import { loadWhipArt } from './render/whipArt';
import { Progress } from './state/progress';
import { AuthGate } from './ui/authGate';
import { GameUI } from './ui/ui';
import { UpdateCheck } from './update/check';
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
  let floors: Floors | null = null;
  /** The floor on screen, which is what every button acts on. */
  const active = (): Game | null => floors?.game ?? game;
  document.title = CONFIG.officeName;
  const updates = new UpdateCheck({ search: window.location.search });
  const loadTasks = createTaskListLoader();
  const ui = new GameUI(root, {
    onPlay: () => game?.start(),
    onDialogueAdvance: () => active()?.advanceDialogue(),
    onToggleDirectory: () => active()?.toggleDirectory(),
    onCloseDirectory: () => active()?.closeDirectory(),
    onResetProgress: () => active()?.resetProgress(),
    onCloseLaptop: () => active()?.closeLaptop(),
    onToggleLinks: () => active()?.openLinks(),
    onHomeFloor: () => floors?.home(),
    onGiveTask: () => active()?.giveTask(),
    onSendTask: async (task) => (await active()?.sendTask(task)) ?? null,
    onCloseTask: () => active()?.closeTask(),
    onDismissUpdate: (version) => updates.dismiss(version),
  }, createActivityLoader(), createHistoryLoader(), { name: CONFIG.officeName, coworkers: CONFIG.coworkers.length }, loadTasks);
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
      // Visitors from other offices may wear any look, so all of them are loaded.
      loadImages([...new Set([...listAssets(world), ...listAssets(empty)])], (path) => assetUrl(path), (f) => ui.setLoading(f)),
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
        running.setOwner(false);
        ui.setUpdate(null);
        void gate.open().then(() => {
          live.start();
          refreshOwner();
        });
      },
    });
    const onElevator = (): void => ui.openLinks();
    const running = new Game({
      world, renderer, ui, input, touch, progress: new Progress(), sound,
      tasks: new TaskLedger(),
      sendWhip: (botId) => live.whip(botId),
      sendTask: sendOwnerTask,
      loadTasks,
      onElevator,
    });
    game = running;
    /** Tasks and the update note are for someone who showed the passcode, never for a visitor. */
    const refreshOwner = (): void => {
      if (!hasApi) return;
      void checkOwner().then(async (owner) => {
        if (owner === null) return;
        running.setOwner(owner);
        ui.setUpdate(owner ? await updates.available() : null);
      });
    };
    refreshOwner();
    const client = new LinksClient();
    const lit = (on: boolean): void => {
      running.setElevatorLit(on);
    };
    const building = new Floors({
      home: running,
      client,
      empty,
      makeGame: (floor, remote) => {
        const made = new Game({ world: floor, renderer, ui, input, touch, progress: new Progress(null), onElevator, remote });
        made.setElevatorLit(true);
        return made;
      },
      show: (floor) => {
        renderer.setWorld(floor ?? world);
        // No whip and no tally of woken slackers on a visit.
        touch.setWhipAllowed(floor === null);
        if (floor) ui.setProductivity(0);
      },
      bar: (text) => ui.setFloor(text),
      toast: (text) => ui.toast(text),
      narrow: () => window.innerWidth < window.innerHeight,
      // Too little height for three rows of desks at a readable zoom, under the header and over the controls.
      squat: () => window.innerHeight < 786,
    });
    floors = building;
    ui.setupLinks({
      client,
      current: () => building.current,
      go: async (ref, number, label) => {
        building.game.closeLinks();
        if (ref) await building.go(ref, number, label);
        else building.home();
      },
      close: () => building.game.closeLinks(),
      lit,
    });
    installDebug(() => building.game);
    running.startIn(query.get('map') ?? '');
    if (statusMode) {
      running.applyStatus('local', demoStatus(statusMode), { showcase: statusMode === 'demo-swarm' });
    } else if (hasApi) {
      live.setHidden(document.hidden);
      // Phones differ in which of these they send for a player who comes back from another app.
      const catchUp = (): void => {
        live.setHidden(document.hidden);
        live.refresh();
        refreshOwner();
      };
      document.addEventListener('visibilitychange', catchUp);
      window.addEventListener('focus', catchUp);
      window.addEventListener('pageshow', catchUp);
      live.start();
    }
    // Lights the elevator when there is somewhere to go.
    if (hasApi) {
      void client.overview().then((result) => {
        if (result.ok) lit(result.value.links.length > 0 || result.value.invites.some((invite) => invite.guestFloor));
      });
    }

    for (const name of query.get('react')?.split(',') ?? []) running.previewTask(name);

    let last = performance.now();
    const tick = (now: number): void => {
      // Nobody walks around behind a locked door.
      if (!gate.isOpen) building.game.frame((now - last) / 1000);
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
