import type { WhipSound } from './audio/whip';
import type { ShareLevel } from './links/types';
import { pickReaction, pickSwarmLine, slackHabits } from './content/reactions';
import { staffInfo } from './content/staff';
import type { Input } from './input/input';
import type { TouchControls } from './input/touch';
import { pickHangout } from './live/breaks';
import { NOT_SET_UP, type SendResult, type TaskListLoader } from './live/ownerTasks';
import { MAX_SWARM, type BotLive, type LiveBots } from './live/status';
import { TaskLedger } from './live/tasks';
import { BURST_TIME, PUFF_TIME } from './render/liveFx';
import { SPARK_TIME, type Actor, type Effect, type Marker, type Renderer, type Spark } from './render/renderer';
import type { OverlayName } from './render/whipArt';
import {
  createActivity,
  OPENING_SLACK_TIME,
  ordersFor,
  setDuty,
  settleActivity,
  startSlacking,
  STARTLED_TIME,
  updateActivity,
  whipActivity,
  type Activity,
  type ActivityMode,
  type Pastime,
  type Reaction,
  type SlackKind,
} from './sim/activity';
import { buildCollision, feetBlocked, footRect, rectsOverlap, type CollisionWorld } from './sim/collision';
import { DoorTrigger } from './sim/doors';
import { errandOrders, hasArrived, headFor, nextPassage, PATIENCE, POP_TIME, TYPE_TIME, type Errand } from './sim/errand';
import { facingToward, findTarget, type Target } from './sim/interaction';
import { deskComesFirst, deskEdge, findLaptops, nearestLaptop, type LaptopSpot } from './sim/laptops';
import { facingFor, moveWithCollision, normalizeInput } from './sim/movement';
import { beginTalk, createNpc, endTalk, updateNpc, type NpcContext, type NpcState } from './sim/npc';
import { canReach, findWhipTarget, Whip, type WhipCandidate, type WhipPhase } from './sim/whip';
import type { Progress } from './state/progress';
import {
  OWN_OFFICE,
  PLAYER_ID,
  tileCenter,
  type DoorDef,
  type Facing,
  type HangoutDef,
  type MapDef,
  type Mood,
  type NpcDef,
  type ObjectDef,
  type Rect,
  type Vec2,
  type WorldData,
} from './types';
import type { SharedLaptop } from './ui/laptop';
import type { DialogueView, DirectoryEntry, DirectoryRoom, GameUI, LiveNote } from './ui/ui';
import { ELEVATOR_ID, elevatorObject } from './world/elevator';
import { assetUrl } from './world/loader';

const BREAK_ROOM = 'breakroom';
const PLAYER_SPEED = 4.2;
const FADE_OUT = 0.2;
const FADE_IN = 0.28;
const MAX_STEP = 1 / 20;
/** Leaning on a coworker this long lets the player squeeze past, so nobody can seal a hallway. */
const SQUEEZE_AFTER = 0.6;
const SPEECH_TIME = 2.6;
/** How long the news about a task somewhere else stays up, for someone who only just looks back at the screen. */
const NEWS_MS = 5000;
/** More names than this do not fit on a phone. */
const NEWS_NAMES = 3;
/** How long the "!" stays over someone who was just given a task. */
const SENT_TIME = 4;
/** Art pixels above the feet where the whip lands. */
const HIT_HEIGHT = 24;
/** Art pixels from the foot of a desk to the top of what stands on it. */
const DESK_HEIGHT = 46;
/** How long everyone types like mad after a swarm boost. */
const BUSY_TIME = 3;
/** Seconds between the boosts of the screenshot mode. */
const SHOWCASE_EVERY = 3.5;
const SLACK_KINDS: readonly SlackKind[] = ['doze', 'phone', 'shuffle'];
const SLACK_OVERLAY: Readonly<Record<SlackKind, OverlayName>> = { doze: 'zzz', phone: 'phone', shuffle: 'slacking' };

type Mode = 'title' | 'play' | 'leaving' | 'dialogue' | 'directory' | 'laptop' | 'links' | 'task';

/** A coworker's body, mood, and whatever they are blurting out. */
interface Bot {
  /** Whose coworker this is. It stays with them in every room. */
  readonly office: string;
  npc: NpcState;
  activity: Activity;
  speech: { text: string; left: number } | null;
  lastLines: Partial<Record<Reaction, string>>;
  lastSwarmLine?: string;
  /** Where the world data puts this coworker. */
  readonly home: { room: Room; def: NpcDef };
  /** The room this coworker is in right now. */
  room: Room;
  /** Where the break takes place. Null at the desk, and without live status. */
  spot: HangoutDef | null;
  /** Null without live status. */
  live: BotLive | null;
  /** Seconds of frantic typing left. */
  busy: number;
  /** Seconds left of the "!" for a task the owner just gave. */
  sent: number;
  /** A new task nobody has seen the reaction to yet. The id is null for a preview. */
  task: { id: number | null } | null;
  /** On the way to the desk because of a new task. */
  errand: Errand | null;
}

/** Real status from the server, or a made up one for tests and screenshots. */
export type LiveSource = 'live' | 'local';

export interface LiveOptions {
  /** Coworkers whose swarm may be out of date in this status, see LiveHandlers. */
  boosted?: ReadonlySet<string>;
  /** Keeps every swarm bursting, for screenshots. */
  showcase?: boolean;
}

interface Room {
  map: MapDef;
  collision: CollisionWorld;
  bots: Bot[];
  /** The bodies of the same coworkers, in the same order. */
  readonly npcs: NpcState[];
  laptops: LaptopSpot[];
  /** The things to look at, with the elevator when this room has one. */
  objects: ObjectDef[];
  /** Break spots, and the tiles around every desk. Nobody on a stroll rests there. */
  readonly reserved: readonly Vec2[];
}

export interface WhipResult {
  /** Null for a crack in thin air. */
  botId: string | null;
  reaction: Reaction | 'swarm' | null;
  line: string | null;
}

/** What the player asked for in this step. */
interface Pressed {
  interact: boolean;
  whip: boolean;
  directory: boolean;
  laptop: boolean;
}

interface Conversation {
  target: Target;
  view: DialogueView;
  npc: NpcState | null;
  newlyMet: boolean;
}

/** Set for a floor of another office, which can be looked around but not whipped. */
export interface RemoteFloor {
  officeName: string;
  shareLevel: ShareLevel;
  laptop(botId: string): SharedLaptop;
}

export interface GameDeps {
  world: WorldData;
  renderer: Renderer;
  ui: GameUI;
  input: Input;
  touch: TouchControls;
  progress: Progress;
  sound?: WhipSound;
  /** Passes a swarm boost on to the real coworker. Gives the new swarm level, or null when that did not work. */
  sendWhip?: (botId: string) => Promise<number | null>;
  /** Hands the owner's task for one coworker to the server. */
  sendTask?: (botId: string, task: string) => Promise<SendResult>;
  /** The tasks given so far, which also tells whether tasks can be delivered. */
  loadTasks?: TaskListLoader;
  /** For repeatable tests. */
  rng?: () => number;
  /** Which reactions to new tasks were shown already. Forgets with the page when left out. */
  tasks?: TaskLedger;
  /** The time in milliseconds, which decides who spends the break where. */
  now?: () => number;
  /** Opens the floor picker. Without it there is no elevator in the lobby. */
  onElevator?: () => void;
  remote?: RemoteFloor;
}

export interface BotStatus {
  mode: ActivityMode;
  slack: SlackKind | null;
  annoyed: boolean;
  /** Seconds left in this mode, null for someone who just keeps working. */
  secondsLeft: number | null;
  diligent: boolean;
  speech: string | null;
}

export interface GameState {
  mode: Mode;
  map: string;
  mapName: string;
  player: { x: number; y: number; tileX: number; tileY: number; facing: Facing; moving: boolean };
  nearby: { kind: 'npc' | 'object'; id: string; name: string } | null;
  dialogue: { open: boolean; kind?: 'npc' | 'object'; id?: string; name?: string; text?: string };
  /** Whose laptop is within reach, and whose is open. */
  laptop: { near: string | null; open: string | null };
  npcs: {
    id: string;
    /** 'own', or which linked office. */
    office: string;
    x: number;
    y: number;
    facing: Facing;
    moving: boolean;
    mode: string;
    activity: BotStatus;
    live: BotLive | null;
    /** What the reaction to a new task has come to. */
    errand: Errand['phase'] | null;
  }[];
  /** Null without live status. */
  live: { source: LiveSource; working: number; idle: number } | null;
  whip: {
    phase: WhipPhase;
    /** Seconds until the next swing. */
    cooldown: number;
    /** Who a crack would reach right now, or who the current swing is aimed at. */
    target: string | null;
    cracks: number;
    /** How many slackers were sent back to work. */
    productivity: number;
    sparks: number;
    last: WhipResult | null;
  };
  met: string[];
  total: number;
}

export class Game {
  private readonly rooms = new Map<string, Room>();
  private readonly npcIds: string[] = [];
  /** Everyone, in the order of the world data. */
  private readonly bots: Bot[] = [];
  /** The break spots of everyone, with the one in the Break Room first. */
  private readonly hangouts = new Map<string, { room: Room; spot: HangoutDef; bot: string }[]>();
  private liveSource: LiveSource | null = null;
  private showcase = false;
  private showcaseTimer = 0;
  private effects: Effect[] = [];
  /** Counts the boosts, so only the answer to the last one changes the message. */
  private boosts = 0;
  private elevatorLit = false;
  private readonly doorTrigger = new DoorTrigger();
  private readonly player: Actor = {
    id: PLAYER_ID,
    x: 0,
    y: 0,
    facing: 'down',
    moving: false,
    animTime: 0,
    color: '#d9542b',
  };
  private room: Room;
  private mode: Mode = 'title';
  private target: Target | null = null;
  private laptop: LaptopSpot | null = null;
  private openLaptopId: string | null = null;
  private conversation: Conversation | null = null;
  /** Whether the player showed the owner passcode. The server checks again for itself. */
  private owner = false;
  /** Who the open task box is for, and a count that tells one box from the next. */
  private taskFor: { bot: Bot; visit: number } | null = null;
  private taskVisits = 0;
  private exit: DoorDef | null = null;
  private fade = 0;
  private squeeze = 0;
  private dialogueShift = 0;
  private time = 0;
  private readonly rng: () => number;
  private readonly now: () => number;
  private readonly tasks: TaskLedger;
  private readonly whip = new Whip();
  private whipTarget: string | null = null;
  private whipHot = false;
  private whipHint: string | null = null;
  private sparks: Spark[] = [];
  private cracks = 0;
  private productivity = 0;
  private lastWhip: WhipResult | null = null;

  constructor(private readonly deps: GameDeps) {
    const { world } = deps;
    this.rng = deps.rng ?? Math.random;
    this.now = deps.now ?? Date.now;
    this.tasks = deps.tasks ?? new TaskLedger(null);
    for (const source of Object.values(world.maps)) {
      const map = source;
      const elevator = deps.onElevator ? elevatorObject(map, world.tiles) : null;
      const room: Room = {
        map,
        collision: buildCollision(map, world.tiles),
        bots: [],
        get npcs() {
          return this.bots.map((bot) => bot.npc);
        },
        laptops: findLaptops(map),
        objects: elevator ? [...map.objects, elevator] : map.objects,
        reserved: [...map.npcs.flatMap(tilesAround), ...(map.hangouts ?? [])],
      };
      room.bots = map.npcs.map((def): Bot => ({
        office: def.office ?? OWN_OFFICE,
        npc: createNpc(def, this.rng),
        activity: createActivity(def, slackHabits(def.id), this.rng),
        speech: null,
        lastLines: {},
        home: { room, def },
        room,
        spot: null,
        live: null,
        busy: 0,
        sent: 0,
        task: null,
        errand: null,
      }));
      const first = room.bots.find((bot) => bot.activity.kinds.length > 0);
      // On a linked floor nobody is made up to be slacking, their status is real.
      if (first && !deps.remote) this.nodOff(first, first.activity.kinds[0] ?? 'doze', OPENING_SLACK_TIME);
      this.rooms.set(map.id, room);
      for (const bot of room.bots) {
        this.bots.push(bot);
        this.npcIds.push(bot.npc.id);
      }
      for (const spot of map.hangouts ?? []) {
        const spots = this.hangouts.get(spot.bot) ?? [];
        spots[map.id === BREAK_ROOM ? 'unshift' : 'push']({ room, spot, bot: spot.bot });
        this.hangouts.set(spot.bot, spots);
      }
    }
    const start = this.rooms.get(world.startMap);
    if (!start) throw new Error('The start room is missing from the world data.');
    this.room = start;
    this.place(start, tileCenter(start.map.spawn.x, start.map.spawn.y), 'down');
    this.refreshProgress();
  }

  /** Opens the office in another room than the lobby. Only works on the title screen. */
  startIn(mapId: string): boolean {
    const room = this.rooms.get(mapId);
    if (!room || this.mode !== 'title') return false;
    this.place(room, tileCenter(room.map.spawn.x, room.map.spawn.y), 'down');
    return true;
  }

  /** Sends everyone with work to their desk and everyone else on a break. Coworkers left out stay as they are. */
  applyStatus(source: LiveSource, bots: LiveBots, { boosted, showcase = false }: LiveOptions = {}): void {
    this.liveSource = source;
    this.showcase = showcase;
    let changed = false;
    for (const bot of this.bots) {
      const fresh = bots.get(bot.npc.id);
      if (!fresh) continue;
      const { live } = bot;
      const { newTask } = fresh;
      if (newTask && fresh.status === 'working' && this.tasks.isNew(bot.npc.id, newTask)) bot.task = { id: newTask };
      const swarm =
        live?.status === 'working' && fresh.status === 'working' && boosted?.has(bot.npc.id) ? live.swarm : fresh.swarm;
      if (live && live.status === fresh.status && live.task === fresh.task && live.swarm === swarm) continue;
      bot.live = { ...fresh, swarm };
      changed = true;
    }
    // Even without news, somebody may be done with their coffee by now.
    const moved = this.settleBots();
    if (!changed && !moved) return;
    if (this.mode === 'directory') this.openDirectory();
  }

  start(): void {
    if (this.mode !== 'title') return;
    this.mode = 'play';
    this.deps.input.clear();
    this.deps.ui.hideTitle();
    this.deps.touch.setVisible(true);
    // A linked floor has its name on the wall and in the bar already.
    if (!this.room.map.linked) this.deps.ui.showBanner(this.room.map.name);
  }

  /** Advances by real elapsed seconds. Long gaps, such as a hidden tab, are cut short. */
  frame(elapsed: number): void {
    let left = Math.min(Math.max(elapsed, 0), 0.2);
    while (left > 0) {
      const dt = Math.min(left, MAX_STEP);
      this.update(dt);
      left -= dt;
    }
    this.draw();
  }

  /** Shows the light on the elevator once there is another floor to go to. */
  setElevatorLit(lit: boolean): void {
    this.elevatorLit = lit;
  }

  /** The floor picker, from the elevator or the button at the top. */
  openLinks(): void {
    if (this.mode !== 'play' || !this.deps.onElevator) return;
    this.mode = 'links';
    this.whip.cancel();
    this.standStill();
    this.setWhipHot(false);
    this.setTarget(null);
    this.deps.ui.setPrompt(null);
    this.deps.touch.setVisible(false);
    this.deps.onElevator();
  }

  closeLinks(): void {
    if (this.mode !== 'links') return;
    this.mode = 'play';
    this.deps.ui.closeLinks();
    this.deps.input.clear();
    this.deps.touch.setVisible(true);
  }

  /** Puts everything away before the player leaves for another floor. */
  suspend(): void {
    if (this.mode === 'dialogue') this.closeDialogue();
    this.closeDirectory();
    this.closeLaptop();
    this.closeTask();
    this.closeLinks();
    this.clearEffects();
    this.setTarget(null);
    this.deps.ui.setPrompt(null);
    this.deps.input.clear();
  }

  /** Takes the screen back after a visit to another floor. */
  resume(): void {
    if (this.mode === 'title') return;
    this.refreshProgress();
    this.deps.ui.setProductivity(this.productivity);
    this.deps.touch.setVisible(true);
    this.deps.ui.showBanner(this.room.map.name);
  }

  advanceDialogue(): void {
    if (this.mode !== 'dialogue') return;
    if (this.deps.ui.finishReveal()) return;
    this.closeDialogue();
  }

  toggleDirectory(): void {
    if (this.mode === 'directory') this.closeDirectory();
    else if (this.mode === 'play') this.openDirectory();
  }

  closeDirectory(): void {
    if (this.mode !== 'directory') return;
    this.mode = 'play';
    this.deps.ui.closeDirectory();
    this.deps.input.clear();
    this.deps.touch.setVisible(true);
  }

  closeLaptop(): void {
    if (this.mode !== 'laptop') return;
    this.mode = 'play';
    this.openLaptopId = null;
    this.deps.ui.closeLaptop();
    this.deps.input.clear();
    this.deps.touch.setVisible(true);
  }

  setOwner(owner: boolean): void {
    this.owner = owner;
    if (!owner) this.closeTask();
  }

  /** Leaves the chat and opens the task box for the same coworker. */
  giveTask(): void {
    const { conversation, deps } = this;
    if (this.mode !== 'dialogue' || !conversation?.view.canGiveTask) return;
    const bot = this.room.bots.find((candidate) => candidate.npc.id === conversation.target.id);
    if (!bot || !this.mayTask(bot)) return;
    this.closeDialogue();
    const visit = ++this.taskVisits;
    this.taskFor = { bot, visit };
    this.mode = 'task';
    this.standStill();
    deps.ui.setPrompt(null);
    deps.touch.setVisible(false);
    deps.ui.openTaskBox(conversation.view.name);
    void deps.loadTasks?.(bot.npc.id).then((list) => {
      if (list && !list.linked && this.taskFor?.visit === visit) deps.ui.blockTaskBox(NOT_SET_UP);
    });
  }

  /** Gives the reason when the task could not be sent, for the box to show, and null otherwise. */
  async sendTask(task: string): Promise<string | null> {
    const { taskFor, deps } = this;
    if (!taskFor || !deps.sendTask) return null;
    const { npc } = taskFor.bot;
    const result = await deps.sendTask(npc.id, task);
    const open = this.taskFor?.visit === taskFor.visit;
    const name = staffInfo(npc.id, npc.def).name;
    if (!result.ok) {
      if (!open) deps.ui.toast(`Task for ${name}: ${result.message}`, undefined, NEWS_MS);
      return result.message;
    }
    if (open) this.closeTask();
    if (!result.delivered) {
      deps.ui.toast(`Saved, but not delivered to ${name}`, undefined, NEWS_MS);
      return null;
    }
    deps.ui.toast(`Sent to ${name}`, undefined, undefined, true);
    taskFor.bot.sent = SENT_TIME;
    return null;
  }

  closeTask(): void {
    if (this.mode !== 'task') return;
    this.mode = 'play';
    this.taskFor = null;
    this.deps.ui.closeTaskBox();
    this.deps.input.clear();
    this.deps.touch.setVisible(true);
  }

  resetProgress(): void {
    this.deps.progress.reset();
    this.refreshProgress();
    if (this.productivity > 0) {
      this.productivity = 0;
      this.deps.ui.setProductivity(0);
    }
    if (this.mode === 'directory') this.openDirectory();
  }

  getState(): GameState {
    const { player, room, target, conversation } = this;
    return {
      mode: this.mode,
      map: room.map.id,
      mapName: room.map.name,
      player: {
        x: player.x,
        y: player.y,
        tileX: Math.floor(player.x),
        tileY: Math.floor(player.y),
        facing: player.facing,
        moving: player.moving,
      },
      nearby: target ? { kind: target.kind, id: target.id, name: target.name } : null,
      dialogue: conversation
        ? {
            open: true,
            kind: conversation.target.kind,
            id: conversation.target.id,
            name: conversation.view.name,
            text: conversation.view.text,
          }
        : { open: false },
      laptop: { near: this.laptop?.botId ?? null, open: this.openLaptopId },
      npcs: room.bots.map(({ office, npc, activity, speech, live, errand }) => ({
        id: npc.id,
        office,
        x: npc.x,
        y: npc.y,
        facing: npc.facing,
        moving: npc.moving,
        mode: npc.mode,
        activity: {
          mode: activity.mode,
          slack: activity.slack,
          annoyed: activity.annoyed > 0,
          secondsLeft:
            !Number.isFinite(activity.timer) ||
            (activity.mode === 'working' && (activity.kinds.length === 0 || activity.duty === 'desk'))
              ? null
              : activity.timer,
          diligent: activity.kinds.length === 0,
          speech: speech?.text ?? null,
        },
        live: live && { ...live },
        errand: errand?.phase ?? null,
      })),
      live: this.liveSource && {
        source: this.liveSource,
        working: this.bots.filter((bot) => bot.live?.status === 'working').length,
        idle: this.bots.filter((bot) => bot.live?.status === 'idle').length,
      },
      whip: {
        phase: this.whip.phase,
        cooldown: this.whip.cooldown,
        target: this.whip.swinging ? this.whip.targetId : this.whipTarget,
        cracks: this.cracks,
        productivity: this.productivity,
        sparks: this.sparks.length,
        last: this.lastWhip ? { ...this.lastWhip } : null,
      },
      met: this.npcIds.filter((id) => this.deps.progress.hasMet(id)),
      total: this.npcIds.length,
    };
  }

  /** Whole numbers mean a tile and land on its center. Returns false when the spot is not usable. */
  teleport(mapId: string, x: number, y: number): boolean {
    const room = this.rooms.get(mapId);
    if (!room || this.mode === 'title' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const at = Number.isInteger(x) && Number.isInteger(y) ? tileCenter(x, y) : { x, y };
    if (feetBlocked(room.collision, at.x, at.y)) return false;
    if (this.mode === 'dialogue') this.closeDialogue();
    if (this.mode === 'directory') this.closeDirectory();
    this.closeLaptop();
    this.closeTask();
    this.mode = 'play';
    this.exit = null;
    this.setFade(0);
    this.enter(room, at, this.player.facing);
    return true;
  }

  /** Makes a coworker in any room start slacking, for checks and tests. */
  slack(id: string, kind?: SlackKind): boolean {
    if (kind !== undefined && !SLACK_KINDS.includes(kind)) return false;
    const bot = this.bots.find((candidate) => candidate.npc.id === id);
    if (!bot) return false;
    this.nodOff(bot, kind ?? bot.activity.kinds[0] ?? 'doze', OPENING_SLACK_TIME);
    return true;
  }

  /** Shows the reaction to a new task, by id or name, without a task and without telling the server. */
  previewTask(name: string): boolean {
    const plain = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '');
    const wanted = plain(name);
    const bot = this.bots.find(({ npc }) => wanted !== '' && [npc.id, staffInfo(npc.id, npc.def).name].some((text) => plain(text) === wanted));
    if (!bot || bot.errand || bot.task) return false;
    bot.task = { id: null };
    return true;
  }

  /** Puts everyone where their live status says. Someone in the middle of a chat leaves right after it. True for news. */
  private settleBots(): boolean {
    const now = this.now();
    let moved = false;
    for (const bot of this.bots) {
      const { live, home, activity } = bot;
      if (!live || this.conversation?.npc === bot.npc) continue;
      const working = live.status === 'working';
      if (!working && bot.task?.id) bot.task = null;
      if (!working && bot.errand && !bot.errand.preview) bot.errand = null;
      // Whoever has a new task gets to the desk on foot, for the player to see.
      if (bot.errand || (bot.task && activity.duty !== 'free')) continue;
      // The page may have been closed for the walk, so that begins at the break they were on.
      const onBreak = !working || (bot.task?.id && !this.tasks.wasAtDesk(bot.npc.id));
      if (this.liveSource === 'live' && !bot.task) this.tasks.setAtDesk(bot.npc.id, working);
      const hangout = onBreak ? pickHangout(this.hangouts.get(bot.npc.id) ?? [], now) : undefined;
      const spot = hangout?.spot ?? null;
      const duty = onBreak ? 'break' : 'desk';
      if (activity.duty === duty && bot.spot === spot) continue;
      moved = true;
      bot.spot = spot;
      const wander = spot?.wander ?? 0;
      setDuty(activity, duty, spot && pastimeAt(spot), this.rng);
      bot.busy = 0;
      bot.speech = null;

      const room = hangout?.room ?? home.room;
      const { x, y, facing } = spot ?? home.def;
      const before = { room: bot.room, x: bot.npc.x, y: bot.npc.y };
      // With live status only strollers leave their spot, so a full Break Room never gets in anybody's way.
      const behavior = wander > 0 ? 'wander' : 'desk';
      bot.npc = createNpc({ ...home.def, x, y, facing, behavior, wanderRadius: wander }, this.rng);
      this.changeRoom(bot, room);
      if (this.mode === 'title' || (before.room === room && before.x === bot.npc.x && before.y === bot.npc.y)) continue;
      this.puff(before.room, before.x, before.y);
      this.puff(room, bot.npc.x, bot.npc.y);
    }
    return moved;
  }

  private changeRoom(bot: Bot, room: Room): void {
    if (room === bot.room) return;
    bot.room.bots = bot.room.bots.filter((other) => other !== bot);
    room.bots.push(bot);
    bot.room = room;
  }

  private puff(room: Room, x: number, y: number): void {
    if (room === this.room) this.effects.push({ kind: 'puff', x, y, age: 0, swarm: 0 });
  }

  /** Once the player is there to see it, everyone with a new task jumps up. News from out of sight comes as a message. */
  private startErrands(): void {
    const elsewhere: Bot[] = [];
    for (const bot of this.bots) {
      const { task, npc, room, activity } = bot;
      if (!task) continue;
      bot.task = null;
      if (task.id !== null) {
        this.tasks.markShown(npc.id, task.id);
        if (this.liveSource === 'live') this.tasks.setAtDesk(npc.id, true);
      }
      bot.errand = { phase: 'pop', left: POP_TIME, preview: task.id === null };
      bot.spot = null;
      bot.speech = null;
      bot.busy = 0;
      setDuty(activity, 'desk', null, this.rng);
      npc.facing = 'down';
      if (room !== this.room || !this.deps.renderer.shows(npc.id, npc.x, npc.y)) elsewhere.push(bot);
    }
    const [first] = elsewhere;
    if (!first) return;
    const names = elsewhere.slice(0, NEWS_NAMES).map(({ npc }) => staffInfo(npc.id, npc.def).name);
    if (elsewhere.length > NEWS_NAMES) names.push(`${elsewhere.length - NEWS_NAMES} more`);
    const last = names.pop();
    const who = names.length > 0 ? `${names.join(', ')} and ${last}` : last;
    const where = elsewhere.every((bot) => bot.room === first.room) ? first.room.map.name : 'Around the office';
    this.deps.ui.toast(`! ${who} got a new task`, where, NEWS_MS);
  }

  private stepErrand(bot: Bot, errand: Errand, dt: number, ctx: NpcContext): void {
    updateNpc(bot.npc, dt, { ...ctx, orders: errandOrders(errand) });
    if (bot.npc.mode === 'talk') return;
    errand.left -= dt;
    if (errand.phase === 'walk') {
      const arrived = hasArrived(bot.npc);
      if (!arrived && errand.left > 0) return;
      const passage = nextPassage(this.deps.world.maps, bot.room.map.id, bot.home.room.map.id);
      const room = passage && arrived ? this.rooms.get(passage.to) : undefined;
      if (passage && room) {
        this.puff(bot.room, bot.npc.x, bot.npc.y);
        this.changeRoom(bot, room);
        Object.assign(bot.npc, tileCenter(passage.toX, passage.toY));
        this.puff(room, bot.npc.x, bot.npc.y);
        this.walkOn(bot, errand);
      } else this.sitDown(bot, errand, !arrived);
      return;
    }
    if (errand.left > 0) return;
    if (errand.phase === 'pop') this.walkOn(bot, errand);
    else this.endPreview(bot);
  }

  /** Sets off for the desk, or for the next door on the way there. */
  private walkOn(bot: Bot, errand: Errand): void {
    const { def, room } = bot.home;
    headFor(bot.npc, def, nextPassage(this.deps.world.maps, bot.room.map.id, room.map.id) ?? def);
    errand.phase = 'walk';
    errand.left = PATIENCE;
  }

  private sitDown(bot: Bot, errand: Errand, shortcut: boolean): void {
    const { def, room } = bot.home;
    if (shortcut) {
      this.puff(bot.room, bot.npc.x, bot.npc.y);
      this.changeRoom(bot, room);
      this.puff(room, def.x + 0.5, def.y + 0.5);
    }
    bot.npc = createNpc({ ...def, behavior: 'desk', wanderRadius: 0 }, this.rng);
    bot.busy = TYPE_TIME;
    if (errand.preview) Object.assign(errand, { phase: 'type', left: TYPE_TIME });
    else bot.errand = null;
  }

  private endPreview(bot: Bot): void {
    bot.errand = null;
    bot.busy = 0;
    if (bot.live) {
      this.settleBots();
      return;
    }
    setDuty(bot.activity, 'free', null, this.rng);
    bot.npc = createNpc(bot.home.def, this.rng);
  }

  private update(dt: number): void {
    const { input } = this.deps;
    this.time += dt;
    this.player.animTime += dt;
    // The office holds its breath behind the title screen, a dialogue, the directory or a laptop.
    if (this.mode === 'play' || this.mode === 'leaving') {
      if (this.mode === 'play') this.startErrands();
      this.updateBots(dt);
      this.updateEffects(dt);
      for (const bot of this.bots) bot.sent = Math.max(bot.sent - dt, 0);
    }

    const interact = input.takeInteract();
    const advance = input.takeAdvance();
    const whip = input.takeWhip();
    const directory = input.takeDirectory();
    const laptop = input.takeLaptop();
    const cancel = input.takeCancel();
    const giveTask = input.takeTask();

    const shift = this.mode === 'dialogue' ? 1 : 0;
    this.dialogueShift += (shift - this.dialogueShift) * Math.min(dt * 10, 1);
    if (this.fade > 0 && this.mode !== 'leaving') this.setFade(Math.max(this.fade - dt / FADE_IN, 0));

    switch (this.mode) {
      case 'title':
        return;
      case 'dialogue':
        if (cancel) this.closeDialogue();
        else if (giveTask) this.giveTask();
        else if (interact || advance) this.advanceDialogue();
        return;
      case 'directory':
        if (cancel || directory) this.closeDirectory();
        return;
      case 'laptop':
        if (cancel || laptop) this.closeLaptop();
        return;
      case 'links':
        if (cancel) this.closeLinks();
        return;
      case 'task':
        if (cancel) this.closeTask();
        return;
      case 'leaving':
        this.setFade(Math.min(this.fade + dt / FADE_OUT, 1));
        if (this.fade >= 1) this.finishExit();
        return;
      case 'play':
        this.updatePlay(dt, { interact, whip, directory, laptop });
        return;
    }
  }

  private updatePlay(dt: number, pressed: Pressed): void {
    if (this.whip.update(dt)) this.landCrack();
    if (this.whip.swinging) this.player.moving = false;
    else this.movePlayer(dt);
    const door = this.doorTrigger.update(this.room.map, this.player.x, this.player.y);
    if (door && this.rooms.has(door.target)) {
      this.exit = door;
      this.mode = 'leaving';
      this.setWhipHot(false);
      this.setTarget(null);
      return;
    }
    const prey = this.deps.remote ? null : findWhipTarget(this.player, this.whipCandidates(), this.room.collision);
    this.whipTarget = prey?.id ?? null;
    const boostable = prey !== null && !prey.slacking && this.worksLive(prey.id);
    this.setWhipHot(prey?.slacking === true || boostable);
    this.whipHint = !this.whipHot ? null : boostable ? 'F  Boost the swarm' : 'F  Whip the slacker';
    let target = findTarget(this.player, this.room.npcs, this.room.objects);
    let laptop = nearestLaptop(this.player, this.room.laptops, target?.id);
    if (laptop && this.isBesideDesk(target, laptop)) {
      target = findTarget(this.player, this.room.npcs, []);
      laptop = nearestLaptop(this.player, this.room.laptops, target?.id);
    }
    this.setTarget(target, laptop);
    // One action per step, so no key press can both talk and whip.
    const free = this.whip.phase !== 'windup';
    // Coworkers sit right behind their laptops, so talking comes first and the laptop has a key of its own.
    if (pressed.interact && this.target && free) this.talk(this.target);
    else if ((pressed.laptop || pressed.interact) && this.laptop && free) this.openLaptop(this.laptop);
    else if (pressed.whip && !this.deps.remote) this.swing(prey);
    else if (pressed.directory) this.openDirectory();
  }

  /** Whether the target is only a thing next to the desk the player is using. */
  private isBesideDesk(target: Target | null, { desk }: LaptopSpot): boolean {
    if (target?.kind !== 'object') return false;
    const object = this.room.objects.find((candidate) => candidate.id === target.id);
    return object !== undefined && deskComesFirst(this.player, desk, tileCenter(object.x, object.y));
  }

  private movePlayer(dt: number): void {
    const { player, room } = this;
    const raw = this.deps.input.move();
    const dir = normalizeInput(raw.x, raw.y);
    const wantsMove = dir.x !== 0 || dir.y !== 0;
    let moved = false;
    if (wantsMove) {
      player.facing = facingFor(dir.x, dir.y, player.facing);
      const dx = dir.x * PLAYER_SPEED * dt;
      const dy = dir.y * PLAYER_SPEED * dt;
      const coworkers = room.npcs.map((npc) => footRect(npc.x, npc.y));
      let next = moveWithCollision(room.collision, player, dx, dy, coworkers);
      const free = moveWithCollision(room.collision, player, dx, dy);
      const heldUp = distance(player, next) < distance(player, free) * 0.5;
      this.squeeze = heldUp ? this.squeeze + dt : 0;
      if (this.squeeze > SQUEEZE_AFTER) next = free;
      moved = distance(player, next) > 0.0005;
      player.x = next.x;
      player.y = next.y;
    } else {
      this.squeeze = 0;
    }
    if (moved !== player.moving) player.animTime = 0;
    player.moving = moved;
  }

  private whipCandidates(): WhipCandidate[] {
    return this.room.bots.map(({ npc, activity }) => ({
      id: npc.id,
      x: npc.x,
      y: npc.y,
      slacking: activity.mode === 'slacking',
      startled: activity.mode === 'startled',
    }));
  }

  private swing(prey: WhipCandidate | null): void {
    const { player } = this;
    if (!this.whip.start(prey?.id ?? null)) return;
    if (prey) player.facing = facingToward(player, prey);
    if (player.moving) player.animTime = 0;
    player.moving = false;
  }

  private landCrack(): void {
    const { player, room, whip, deps } = this;
    this.cracks += 1;
    const bot = room.bots.find((candidate) => candidate.npc.id === whip.targetId);
    const reachable = bot !== undefined && canReach(room.collision, player, bot.npc);
    if (reachable && bot.live?.status === 'working' && bot.activity.mode === 'working') {
      this.boostSwarm(bot, bot.live);
      return;
    }
    const reaction = reachable ? whipActivity(bot.activity) : null;
    if (!bot || !reaction) {
      this.lastWhip = { botId: null, reaction: null, line: null };
      deps.sound?.crack(false);
      return;
    }
    const line = pickReaction(bot.npc.id, reaction, bot.lastLines[reaction], this.rng);
    bot.lastLines[reaction] = line;
    bot.speech = { text: line, left: SPEECH_TIME };
    bot.npc.facing = facingToward(bot.npc, player);
    this.sparks.push({ x: bot.npc.x, y: bot.npc.y, lift: HIT_HEIGHT, age: 0 });
    this.lastWhip = { botId: bot.npc.id, reaction, line };
    deps.sound?.crack(reaction === 'startled');
    if (reaction === 'startled') {
      this.productivity += 1;
      deps.ui.setProductivity(this.productivity);
    }
  }

  /** One more helper for someone who is already hard at work. The real one gets the message in the background. */
  private boostSwarm(bot: Bot, live: BotLive): void {
    const { deps } = this;
    const { id } = bot.npc;
    const full = live.swarm >= MAX_SWARM;
    live.swarm = Math.min(live.swarm + 1, MAX_SWARM);
    const line = pickSwarmLine(bot.lastSwarmLine, this.rng);
    bot.lastSwarmLine = line;
    bot.speech = { text: line, left: SPEECH_TIME };
    bot.npc.facing = bot.npc.def.facing;
    this.sparks.push({ x: bot.npc.x, y: bot.npc.y, lift: HIT_HEIGHT, age: 0 });
    this.burst(bot);
    this.lastWhip = { botId: id, reaction: 'swarm', line };
    deps.sound?.crack(true);

    const message = (): string => (full ? `The swarm is at full size! (x${live.swarm})` : `Swarming +1 agent! (x${live.swarm})`);
    const boost = ++this.boosts;
    if (this.liveSource !== 'live' || !deps.sendWhip) {
      deps.ui.toast(message(), 'Local swarm');
      return;
    }
    deps.ui.toast(message(), 'Sending signal...');
    void deps.sendWhip(id).then((level) => {
      const current = bot.live?.status === 'working' ? bot.live : live;
      // The answer to an earlier crack must not take back a later one.
      if (level !== null && (boost === this.boosts || level > current.swarm)) current.swarm = live.swarm = level;
      if (boost === this.boosts) deps.ui.toast(message(), level === null ? 'Local swarm' : 'Live signal sent');
    });
  }

  private burst(bot: Bot): void {
    bot.busy = BUSY_TIME;
    this.effects.push({ kind: 'burst', x: bot.npc.x, y: bot.npc.y, age: 0, swarm: bot.live?.swarm ?? 0 });
  }

  private worksLive(id: string): boolean {
    return this.room.bots.some((bot) => bot.npc.id === id && bot.live?.status === 'working');
  }

  private nodOff(bot: Bot, kind: SlackKind, seconds: number): void {
    startSlacking(bot.activity, bot.npc.def, kind, seconds);
    this.faceFront(bot);
  }

  /** Turned to the desk or the camera, so it is easy to see what a slacker is up to. */
  private faceFront({ npc, activity }: Bot): void {
    if (activity.slack === 'shuffle' || npc.mode === 'talk') return;
    npc.facing = npc.def.behavior === 'desk' ? npc.def.facing : 'down';
  }

  private updateEffects(dt: number): void {
    for (const spark of this.sparks) spark.age += dt;
    this.sparks = this.sparks.filter((spark) => spark.age < SPARK_TIME);
    for (const effect of this.effects) effect.age += dt;
    this.effects = this.effects.filter(({ kind, age }) => age < (kind === 'burst' ? BURST_TIME : PUFF_TIME));
    this.showcaseTimer -= dt;
    if (this.showcase && this.showcaseTimer <= 0) {
      this.showcaseTimer = SHOWCASE_EVERY;
      for (const bot of this.room.bots) if (bot.live && bot.live.swarm > 0) this.burst(bot);
    }
    for (const bot of this.room.bots) {
      bot.busy = Math.max(bot.busy - dt, 0);
      if (!bot.speech) continue;
      bot.speech.left -= dt;
      if (bot.speech.left <= 0) bot.speech = null;
    }
  }

  /** Puts the whip away and finishes every reaction in the current room. */
  private clearEffects(): void {
    this.whip.cancel();
    this.sparks = [];
    this.effects = [];
    this.showcaseTimer = 0;
    this.whipTarget = null;
    this.setWhipHot(false);
    for (const bot of this.room.bots) {
      bot.speech = null;
      bot.busy = 0;
      settleActivity(bot.activity);
    }
  }

  private setWhipHot(hot: boolean): void {
    if (hot === this.whipHot) return;
    this.whipHot = hot;
    this.deps.touch.setWhipHot(hot);
  }

  private updateBots(dt: number): void {
    // Only the room with the player is alive, except for those who are on their way through the others.
    const busyRooms = new Set([this.room, ...this.bots.filter((bot) => bot.errand).map((bot) => bot.room)]);
    for (const room of busyRooms) this.updateRoom(room, dt);
  }

  private updateRoom(room: Room, dt: number): void {
    const { player } = this;
    const feet: Rect[] = room.npcs.map((npc) => footRect(npc.x, npc.y));
    const here = room === this.room ? [footRect(player.x, player.y)] : [];
    room.bots.forEach((bot, index) => {
      if (bot.room !== room || (room !== this.room && !bot.errand)) return;
      const { npc, activity } = bot;
      const before = activity.mode;
      updateActivity(activity, npc.def, dt, npc.mode === 'idle', this.rng);
      if (before !== 'slacking' && activity.mode === 'slacking') this.faceFront(bot);
      const own = footRect(npc.x, npc.y);
      const blockers = [...feet.filter((_, other) => other !== index), ...here];
      const ctx: NpcContext = { map: room.map, collision: room.collision, blockers, rng: this.rng };
      if (bot.errand) {
        // Two people can end up on the same tile behind a door, and then both have to be able to leave it.
        this.stepErrand(bot, bot.errand, dt, { ...ctx, blockers: blockers.filter((rect) => !rectsOverlap(rect, own)) });
        // Out of the door means out of the way.
        feet[index] = bot.room === room ? footRect(bot.npc.x, bot.npc.y) : { x: -9, y: -9, w: 0, h: 0 };
        return;
      }
      updateNpc(npc, dt, {
        ...ctx,
        orders: bot.busy > 0 ? { intent: 'stay', pace: 5 } : ordersFor(activity),
        ...(bot.live ? { reserved: room.reserved } : {}),
      });
      feet[index] = footRect(npc.x, npc.y);
    });
  }

  private talk(target: Target): void {
    const { deps, player, room } = this;
    if (target.kind === 'object' && target.id === ELEVATOR_ID) {
      this.openLinks();
      return;
    }
    let view: DialogueView;
    let npc: NpcState | null = null;
    let newlyMet = false;
    if (target.kind === 'npc') {
      const bot = room.bots.find((candidate) => candidate.npc.id === target.id);
      if (!bot) return;
      npc = bot.npc;
      const live = liveNote(bot);
      const info = staffInfo(npc.id, npc.def);
      const portrait = deps.world.characters[npc.id]?.portrait;
      view = {
        kind: 'npc',
        name: info.name,
        role: info.role,
        job: deps.remote ? `Works at ${deps.remote.officeName}.` : info.job,
        text: deps.remote
          ? remoteLine(deps.remote.shareLevel, live)
          : live?.task
          ? `Right now I am on this: ${sentence(live.task)}`
          : (info.lines[deps.progress.nextLine(npc.id, info.lines.length)] ?? 'Hello!'),
        color: npc.def.color,
        ...(live ? { live } : {}),
        ...(portrait ? { portrait: assetUrl(portrait) } : {}),
        ...(deps.sendTask && this.mayTask(bot) ? { canGiveTask: true } : {}),
      };
      beginTalk(npc, player);
      player.facing = facingFor(npc.x - player.x, npc.y - player.y, player.facing);
      newlyMet = deps.progress.meet(npc.id);
    } else {
      const object = room.objects.find((candidate) => candidate.id === target.id);
      if (!object) return;
      view = { kind: 'object', name: object.name, text: object.text };
    }
    this.conversation = { target, view, npc, newlyMet };
    this.mode = 'dialogue';
    this.whip.cancel();
    this.standStill();
    deps.ui.setPrompt(null);
    deps.touch.setVisible(false);
    deps.ui.showDialogue(view);
    if (newlyMet) this.refreshProgress();
  }

  private closeDialogue(): void {
    const { deps, conversation } = this;
    if (!conversation) return;
    if (conversation.npc) endTalk(conversation.npc);
    this.conversation = null;
    this.mode = 'play';
    deps.ui.hideDialogue();
    deps.input.clear();
    deps.touch.setVisible(true);
    this.target = null;
    this.settleBots();
    if (conversation.newlyMet) {
      const met = deps.progress.countOf(this.npcIds);
      const total = this.npcIds.length;
      deps.ui.toast(
        met >= total
          ? 'You met the whole team! The office feels like home now.'
          : `You met ${conversation.view.name}! ${met} of ${total} coworkers.`,
      );
    }
  }

  private openLaptop({ botId, desk }: LaptopSpot): void {
    const { deps, player } = this;
    const def = this.npcDef(botId);
    const owner = this.bots.find((bot) => bot.npc.id === botId);
    const live = owner && liveNote(owner);
    const portrait = deps.world.characters[botId]?.portrait;
    this.mode = 'laptop';
    this.openLaptopId = botId;
    this.whip.cancel();
    this.standStill();
    player.facing = facingToward(player, deskEdge(player, desk));
    this.setWhipHot(false);
    this.setTarget(null);
    deps.touch.setVisible(false);
    const { name, role } = staffInfo(botId, def);
    deps.ui.openLaptop({
      id: botId,
      name,
      role,
      portrait: portrait ? assetUrl(portrait) : '',
      ...(live ? { live } : {}),
      ...(deps.remote ? { shared: deps.remote.laptop(botId) } : {}),
      ...(owner && this.mayTask(owner) ? { showTasks: true } : {}),
    });
  }

  /** Tasks are for the owner, and only for this office's own coworkers. */
  private mayTask({ office }: Bot): boolean {
    return this.owner && !this.deps.remote && office === OWN_OFFICE;
  }

  private openDirectory(): void {
    const { deps } = this;
    const maps = Object.values(deps.world.maps);
    const entries = this.bots.map((bot): DirectoryEntry => {
      const { def } = bot.home;
      const { map } = bot.room;
      const info = staffInfo(def.id, def);
      const portrait = deps.world.characters[def.id]?.portrait;
      const live = liveNote(bot);
      return {
        id: def.id,
        name: info.name,
        role: info.role,
        portrait: portrait ? assetUrl(portrait) : '',
        color: def.color,
        mapId: map.id,
        mapName: map.name,
        met: deps.progress.hasMet(def.id),
        ...(live ? { live } : {}),
      };
    });
    const rooms: DirectoryRoom[] = maps.map((map) => ({
      id: map.id,
      name: map.name,
      current: map.id === this.room.map.id,
      exits: [...new Set(map.doors.map((door) => deps.world.maps[door.target]?.name ?? door.label))],
    }));
    this.mode = 'directory';
    this.standStill();
    this.setWhipHot(false);
    this.setTarget(null);
    deps.touch.setVisible(false);
    deps.ui.openDirectory(entries, rooms);
  }

  private finishExit(): void {
    const door = this.exit;
    this.exit = null;
    this.mode = 'play';
    const room = door && this.rooms.get(door.target);
    if (!door || !room) return;
    this.enter(room, tileCenter(door.targetX, door.targetY), door.facing);
  }

  private enter(room: Room, at: Vec2, facing: Facing): void {
    const changed = room !== this.room;
    this.place(room, at, facing);
    if (changed) this.deps.ui.showBanner(room.map.name);
  }

  private place(room: Room, at: Vec2, facing: Facing): void {
    this.clearEffects();
    this.room = room;
    this.player.x = at.x;
    this.player.y = at.y;
    this.player.facing = facing;
    this.squeeze = 0;
    this.doorTrigger.disarm();
    this.setTarget(null);
  }

  private standStill(): void {
    this.player.moving = false;
    this.player.animTime = 0;
    this.deps.input.clear();
    this.deps.touch.reset();
  }

  private setTarget(target: Target | null, laptop: LaptopSpot | null = null): void {
    const { ui, touch } = this.deps;
    if ((laptop === null) !== (this.laptop === null)) touch.setLaptopNear(laptop !== null);
    this.target = target;
    this.laptop = laptop;
    const whipHint = this.whipHot ? this.whipHint : null;
    const laptopHint = laptop ? `Use ${this.laptopName(laptop)}` : null;
    if (!target) {
      ui.setPrompt(laptopHint && `E  ${laptopHint}`, whipHint);
      if (laptop) touch.setTalkEnabled(true, 'Use');
      else touch.setTalkEnabled(false);
      return;
    }
    const name = target.kind === 'npc' ? staffInfo(target.id, this.npcDef(target.id)).name : target.name;
    const elevator = target.kind === 'object' && target.id === ELEVATOR_ID;
    const action = target.kind === 'npc' ? `E  Talk to ${name}` : elevator ? 'E  Take the elevator' : `E  Look at ${name}`;
    ui.setPrompt(action, laptopHint && `L  ${laptopHint}`, whipHint);
    touch.setTalkEnabled(true, target.kind === 'npc' ? 'Talk' : elevator ? 'Ride' : 'Look');
  }

  private laptopName({ botId }: LaptopSpot): string {
    return `${staffInfo(botId, this.npcDef(botId)).name}'s laptop`;
  }

  private npcDef(id: string) {
    return this.bots.find((bot) => bot.npc.id === id)?.home.def;
  }

  private setFade(value: number): void {
    if (value === this.fade) return;
    this.fade = value;
    this.deps.ui.setFade(value);
  }

  private refreshProgress(): void {
    this.deps.ui.setProgress(this.deps.progress.countOf(this.npcIds), this.npcIds.length);
  }

  private marker(): Marker | null {
    const { target, laptop, room, deps } = this;
    if (this.mode !== 'play') return null;
    if (!target) {
      return laptop
        ? { x: laptop.x, y: laptop.y, lift: DESK_HEIGHT, symbol: 'laptop', label: this.laptopName(laptop) }
        : null;
    }
    if (target.kind === 'object') {
      const object = room.objects.find((candidate) => candidate.id === target.id);
      return object
        ? { x: object.x + 0.5, y: object.y + 0.5, lift: object.id === ELEVATOR_ID ? 40 : 12, symbol: 'look', label: object.name }
        : null;
    }
    const bot = room.bots.find((candidate) => candidate.npc.id === target.id);
    // The speech bubble and the start of a new task take the spot above the head. A linked floor has name plates.
    if (!bot || bot.speech || bot.errand?.phase === 'pop' || deps.remote) return null;
    const { npc } = bot;
    return {
      x: npc.x,
      y: npc.y,
      lift: deps.renderer.characterHeight(npc.id),
      symbol: overlayFor(bot) || bot.live ? 'none' : deps.progress.hasMet(npc.id) ? 'talk' : 'new',
      label: staffInfo(npc.id, npc.def).name,
    };
  }

  private botActor(bot: Bot, paused: boolean): Actor {
    const { npc, activity } = bot;
    const actor: Actor = {
      id: npc.id,
      x: npc.x,
      y: npc.y,
      facing: npc.facing,
      // Nobody is left with one foot in the air while the office waits.
      moving: npc.moving && !paused,
      animTime: paused ? this.time : npc.animTime,
      color: npc.def.color,
      overlay: overlayFor(bot),
    };
    const { spot, errand } = bot;
    const atWork = errand ? errand.phase === 'type' : bot.live?.status === 'working' && !spot;
    if (atWork) actor.work = { swarm: bot.live?.swarm ?? 0, busy: bot.busy > 0 };
    if (spot && !isSlack(spot.mood)) {
      actor.mood = { picture: spot.mood, phase: ((spot.x * 5 + spot.y * 3) % 11) / 11 };
    }
    if (this.deps.remote) {
      const working = bot.live?.status === 'working';
      // Only the status and the number of helpers, never the task.
      actor.plate = { name: staffInfo(npc.id, npc.def).name, working, swarm: working ? (bot.live?.swarm ?? 0) : 0 };
    }
    if (paused) return actor;
    if (errand?.phase === 'pop') actor.lift = hop(POP_TIME - errand.left);
    else if (bot.busy > 0 && npc.mode !== 'talk') actor.lift = Math.abs(Math.sin(this.time * 18));
    if (activity.annoyed > 0) actor.shake = Math.sin(this.time * 45);
    else if (activity.mode === 'startled') actor.lift = hop(STARTLED_TIME - activity.timer);
    else if (activity.mode === 'hustling' && !npc.moving) actor.lift = Math.abs(Math.sin(this.time * 14)) * 2;
    else if (activity.slack === 'doze' && npc.mode !== 'talk') actor.lift = Math.sin(this.time * 2) - 1;
    return actor;
  }

  private draw(): void {
    const paused = this.mode !== 'play' && this.mode !== 'leaving';
    const talking = this.mode === 'dialogue';
    this.deps.renderer.draw({
      map: this.room.map,
      laptops: this.room.laptops.flatMap(({ x, y, draw }) => (draw ? [{ x, y, offset: draw }] : [])),
      actors: this.room.bots.map((bot) => this.botActor(bot, paused)),
      swing: this.whip.time,
      sparks: this.sparks,
      effects: this.effects,
      elevator: this.room.objects.some(({ id }) => id === ELEVATOR_ID) ? { lit: this.elevatorLit, ...this.room.map.linked?.elevator } : null,
      // The dialogue panel is the only one talking while it is open.
      bubbles: this.room.bots.flatMap((bot) => {
        const { npc } = bot;
        const speech = bot.speech ?? this.remoteSpeech(bot);
        return speech && !talking
          ? [
              {
                x: npc.x,
                y: npc.y,
                lift: this.deps.renderer.characterHeight(npc.id),
                text: speech.text,
                secondsLeft: speech.left,
              },
            ]
          : [];
      }),
      player: this.player,
      marker: this.marker(),
      dialogue: this.dialogueShift,
      time: this.time,
    });
  }

  /** On another floor, whoever is within reach says what they are up to, as far as their office shares it. */
  private remoteSpeech({ npc, live }: Bot): { text: string; left: number } | null {
    if (!this.deps.remote || this.mode !== 'play' || this.target?.id !== npc.id || live?.status !== 'working') return null;
    const doing = live.swarm > 0 ? `Boosted x${live.swarm}` : 'Working';
    const task = live.task && live.task.length > 90 ? `${live.task.slice(0, 87).trimEnd()}...` : live.task;
    return { text: task ? `${doing}: ${task}` : doing, left: 1 };
  }
}

function remoteLine(level: ShareLevel, live: LiveNote | null): string {
  if (live?.task) return `Right now I am on this: ${sentence(live.task)}`;
  if (!live?.working) return 'I am taking a break at the moment.';
  return level === 'status' ? 'Busy at my desk. Our office only shares desk status.' : 'Busy at my desk.';
}

/** The live status in words, or null without one. */
function liveNote({ live, spot, room }: Bot): LiveNote | null {
  if (!live) return null;
  if (live.status === 'idle') {
    const label = room.map.id === BREAK_ROOM ? 'Break Room' : spot && spot.wander > 0 ? 'Wandering' : 'On a break';
    return { working: false, label, task: null };
  }
  return { working: true, label: live.swarm > 0 ? `Working, swarm x${live.swarm}` : 'Working', task: live.task };
}

function tilesAround({ x, y }: Vec2): Vec2[] {
  return [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => ({ x: x + dx, y: y + dy })));
}

const isSlack = (mood: Mood): mood is SlackKind => SLACK_KINDS.some((kind) => kind === mood);

function pastimeAt({ mood, wander }: HangoutDef): Pastime {
  if (isSlack(mood)) return mood;
  return wander > 0 ? 'stroll' : null;
}

const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

function overlayFor({ npc, activity, errand, sent }: Bot): OverlayName | null {
  if (npc.mode === 'talk') return null;
  // The same "!" as for somebody who jumps up.
  if (sent > 0) return 'startled';
  if (errand?.phase === 'pop') return 'startled';
  if (errand?.phase === 'walk') return 'hustle';
  if (activity.annoyed > 0) return 'annoyed';
  if (activity.mode === 'startled') return 'startled';
  if (activity.mode === 'hustling') return 'hustle';
  return activity.slack ? SLACK_OVERLAY[activity.slack] : null;
}

/** One big jump and a small second bounce, in art pixels. */
function hop(age: number): number {
  const big = 0.45;
  if (age < big) return Math.sin((age / big) * Math.PI) * 16;
  return Math.max(Math.sin(((age - big) / (STARTLED_TIME - big)) * Math.PI) * 5, 0);
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
