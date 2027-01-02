import type { CharacterDef, DoorDef, Facing, LinkedRoom, MapDef, PropPlacement, Vec2, WorldData } from '../types';
import { CRACK_AT, SWING_TIME } from '../sim/whip';
import { ELEVATOR } from '../world/elevator';
import type { ImageMap } from './assets';
import {
  decorateFloorAO,
  decorateFloorBase,
  drawAmbientLife,
  drawPropShadow,
  drawRoomAtmosphere,
  drawStaticFloorPropShadow,
} from './atmosphere';
import { placeBubble, type Rect } from './bubble';
import { cameraAxis, pickScale, type View } from './camera';
import {
  drawActorLightingAccent,
  drawActorShadowDynamic,
  FootstepDust,
  sampleActorAnim,
  type ActorAnimSample,
  type ActorPose,
} from './charAnim';
import {
  drawBurst,
  drawMood,
  drawPuff,
  drawSwarm,
  drawTyping,
  drawWorkBadge,
  type MoodPicture,
  type Pen,
} from './liveFx';
import { decorateRoomFloor, decorateRoomFloorOverlays } from './roomDecor';
import { swingFrame, type OverlayName, type SheetDef, type WhipArt } from './whipArt';

const BACKDROP = '#1b1410';
const DOOR_LABEL_RANGE = 3.2;
const OVERLAY_FPS = 3;
/** Height, in art pixels, kept free for the picture above a head. */
const OVERLAY_ROOM = 32;
/** Empty art pixels at the top of a character frame, above even the tallest hair. */
const HEAD_GAP = 8;
/** Half the width, in art pixels, a speech bubble leaves free for its speaker. */
const SPEAKER_HALF = 16;
/** How long an impact spark lasts. */
export const SPARK_TIME = 0.28;
const BUBBLE_FADE = 0.25;

/** Stand-ins for missing pictures. */
const OVERLAY_TEXT: Readonly<Record<OverlayName, string>> = {
  zzz: 'Zzz',
  phone: 'scroll...',
  slacking: 'so slow...',
  startled: '!!',
  annoyed: '#@!',
  hustle: '>>>',
};
const UI_FONT = 'ui-rounded, "Trebuchet MS", "Segoe UI", system-ui, sans-serif';
const SIGN_FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';

export interface Actor {
  id: string;
  x: number;
  y: number;
  facing: Facing;
  moving: boolean;
  animTime: number;
  color: string;
  /** Picture above the head. */
  overlay?: OverlayName | null;
  /** Art pixels off the ground, and sideways. The shadow stays put. */
  lift?: number;
  shake?: number;
  /** Set for someone who is really working right now: the size of their swarm, and if it just grew. */
  work?: { swarm: number; busy: boolean } | null;
  /** Set for someone on a break, with a number from 0 to 1 that keeps the pictures of a crowd out of step. */
  mood?: { picture: MoodPicture; phase: number } | null;
  /** What the body is up to, for its small movements. */
  pose?: ActorPose;
  /** From 0 to 1, so that a crowd does not move in step. */
  phase?: number;
  /** The name plate on the desk and the status above the head. Only on linked floors. */
  plate?: { name: string; working: boolean; swarm: number } | null;
}

/** A short effect around somebody's feet. */
export interface Effect {
  kind: 'burst' | 'puff';
  x: number;
  y: number;
  /** Seconds since it began. */
  age: number;
  swarm: number;
}

export interface Spark {
  x: number;
  y: number;
  lift: number;
  /** Seconds since the hit. */
  age: number;
}

export interface Bubble {
  x: number;
  y: number;
  /** Height above the point, in art pixels. */
  lift: number;
  text: string;
  secondsLeft: number;
}

export interface Marker {
  x: number;
  y: number;
  /** Height above the point, in art pixels. */
  lift: number;
  /** None shows only the name, for when something else is above the head already. */
  symbol: 'new' | 'talk' | 'look' | 'laptop' | 'none';
  label: string;
}

/** A laptop on a desk whose own picture has no screen. */
export interface DeskLaptop {
  /** Where the desk stands. */
  x: number;
  y: number;
  /** Art pixels from there to the bottom center of the laptop. */
  offset: Vec2;
}

export interface Scene {
  map: MapDef;
  laptops: readonly DeskLaptop[];
  actors: readonly Actor[];
  player: Actor;
  marker: Marker | null;
  /** Seconds into the player's whip swing. */
  swing: number | null;
  sparks: readonly Spark[];
  effects?: readonly Effect[];
  bubbles: readonly Bubble[];
  /** The elevator on the back wall of this room, with its light on when there is somewhere to go. */
  elevator?: { lit: boolean; x?: number; foot?: number } | null;
  /** 0 to 1, slides the view so speakers stay clear of the dialogue panel. */
  dialogue: number;
  time: number;
}

type StatusBox = Rect & { text: string; working: boolean };

type Drawable = {
  y: number;
  order: number;
  prop?: PropPlacement;
  laptop?: DeskLaptop;
  actor?: Actor;
  sample?: ActorAnimSample;
  plate?: Actor;
};

export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private view: View = { width: 1, height: 1, scale: 1 };
  private dpr = 1;
  /** The zoom of the home office. A linked floor may pick another. */
  private homeScale = 1;
  /** The size of names and statuses on a linked floor, 1 being full. */
  private labels = 1;
  private readonly floors = new WeakMap<MapDef, HTMLCanvasElement>();
  private readonly dust = new FootstepDust();
  private whipArt: WhipArt | null = null;
  private reducedMotion = false;
  private hud: () => readonly Rect[] = () => [];
  private camX = 0;
  private camY = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private world: WorldData,
    private readonly images: ImageMap,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('This browser does not support Canvas 2D.');
    this.ctx = ctx;
  }

  resize(cssW: number, cssH: number, devicePixelRatio: number): void {
    this.dpr = Math.min(Math.max(devicePixelRatio || 1, 1), 3);
    const width = Math.max(1, Math.round(cssW * this.dpr));
    const height = Math.max(1, Math.round(cssH * this.dpr));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const small = Math.min(cssW, cssH) < 500;
    this.homeScale = pickScale(width, height, this.world.tileSize, small);
    this.view = { width, height, scale: this.homeScale };
  }

  /** Swaps the people for those of another floor. The rooms themselves stay the same. */
  setWorld(world: WorldData): void {
    this.world = world;
  }

  setWhipArt(art: WhipArt | null): void {
    this.whipArt = art;
  }

  /** Keeps lamps lit and props still. Can change at any time. */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /** Where the interface covers the game right now, in css pixels. Only asked for while somebody speaks. */
  setHud(hud: () => readonly Rect[]): void {
    this.hud = hud;
  }

  characterHeight(id: string): number {
    return this.world.characters[id]?.anchorY ?? 46;
  }

  /** True when somebody standing there is in the picture right now, from the feet to the picture above the head. */
  shows(id: string, x: number, y: number): boolean {
    const at = this.toScreen(x, y);
    const { width, height, scale } = this.view;
    const half = SPEAKER_HALF * scale;
    return at.x >= half && at.x <= width - half && at.y <= height && at.y >= (this.characterHeight(id) - HEAD_GAP + OVERLAY_ROOM) * scale;
  }

  draw(scene: Scene): void {
    const { ctx } = this;
    const { map, player } = scene;
    const fit = map.linked?.fit;
    const size = this.world.tileSize;
    const scale = fit
      ? Math.max(1, Math.min(Math.floor(this.view.width / (size * fit.across)), Math.floor(this.view.height / (size * fit.high))))
      : this.homeScale;
    this.view = { ...this.view, scale };
    const { view } = this;
    const unit = this.world.tileSize * view.scale;
    // Names and statuses shrink a little on a small zoom, or one row of desks would run into the next.
    this.labels = fit ? Math.min(Math.max(unit / (48 * this.dpr), 0.75), 1) : 1;

    this.camX = cameraAxis(Math.round(player.x * unit), view.width, map.width * unit);
    this.camY = cameraAxis(Math.round(player.y * unit), view.height, map.height * unit);
    if (map.linked) {
      // A room that all but fits stays centered, so no desk hangs off one side.
      const spare = view.width - map.width * unit;
      if (spare < 0 && -spare <= 2 * unit) this.camX = -Math.ceil(spare / 2);
      // The player walks low on the screen, which keeps the sign and the first desks in view for as long as possible.
      const lowest = Math.max(map.height * unit - view.height, 0);
      const highest = Math.min((map.linked.fit?.top ?? 0) * unit, lowest);
      if (lowest > 0) this.camY = Math.min(Math.max(Math.round(player.y * unit - view.height * 0.65), highest), lowest);
    }
    const low = Math.round(player.y * unit - view.height * 0.46);
    if (low > this.camY) this.camY += Math.round((low - this.camY) * scene.dialogue);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = BACKDROP;
    ctx.fillRect(0, 0, view.width, view.height);

    const floor = this.floorFor(map);
    ctx.drawImage(floor, -this.camX, -this.camY, floor.width * view.scale, floor.height * view.scale);

    if (scene.elevator) this.drawElevator(scene.elevator);
    const statuses = scene.actors.flatMap((actor) => (actor.plate ? [this.statusBox(actor, actor.plate)] : []));
    const sign = map.linked ? this.drawSign(map.linked.sign, statuses, map.linked.fit?.top ?? 0) : null;

    this.dust.updateAndDraw(
      ctx,
      map.id,
      scene.actors,
      player,
      (x, y) => this.toScreen(x, y),
      view.scale,
      scene.time,
      this.reducedMotion,
    );

    const sampleOf = (actor: Actor): ActorAnimSample =>
      sampleActorAnim(actor, this.world.characters[actor.id], scene.time, this.reducedMotion);
    const drawables: Drawable[] = [];
    for (const prop of map.props) if (prop.layer === 'sorted') drawables.push({ y: prop.y, order: 0, prop });
    for (const laptop of scene.laptops) drawables.push({ y: laptop.y, order: 1, laptop });
    for (const actor of scene.actors) {
      drawables.push({ y: actor.y, order: 2, actor, sample: sampleOf(actor) });
      // A plate hangs on the desk in front, so whoever walks past that desk goes over it.
      if (actor.plate) drawables.push({ y: actor.y + 1.05, order: 1, plate: actor });
    }
    drawables.push({ y: player.y, order: 3, actor: player, sample: sampleOf(player) });
    drawables.sort((a, b) => a.y - b.y || a.order - b.order);
    for (const item of drawables) {
      if (item.prop) {
        const def = this.world.props[item.prop.type];
        if (def) drawPropShadow(ctx, item.prop, def, this.toScreen(item.prop.x, item.prop.y), view.scale, view.width, view.height);
      } else if (item.actor && item.sample) this.drawShadow(item.actor, item.sample);
    }
    for (const item of drawables) {
      if (item.prop) this.drawProp(item.prop);
      else if (item.laptop) this.drawLaptop(item.laptop);
      else if (item.plate?.plate) this.drawPlate(item.plate, item.plate.plate);
      else if (item.actor === player && scene.swing !== null && item.sample) this.drawSwing(player, scene.swing, item.sample, map.id);
      else if (item.actor && item.sample) {
        const { work } = item.actor;
        if (work) drawSwarm(this.penAt(item.actor, scene.time), work.swarm, work.busy, false);
        this.drawActor(item.actor, item.sample, map.id);
      }
    }
    for (const prop of map.props) if (prop.layer === 'above') this.drawProp(prop);

    const atmosphere = {
      ctx,
      map,
      world: this.world,
      laptops: scene.laptops,
      camX: this.camX,
      camY: this.camY,
      width: view.width,
      height: view.height,
      scale: view.scale,
      time: scene.time,
      reducedMotion: this.reducedMotion,
    };
    drawAmbientLife(atmosphere);
    drawRoomAtmosphere(atmosphere);

    if (map.lighting && map.lighting.alpha > 0) {
      ctx.globalAlpha = Math.min(map.lighting.alpha, 1);
      ctx.fillStyle = map.lighting.color;
      ctx.fillRect(-this.camX, -this.camY, map.width * unit, map.height * unit);
      ctx.globalAlpha = 1;
    }

    for (const actor of scene.actors) this.drawLive(actor, scene.time);
    for (const status of statuses) this.drawStatus(status);
    for (const effect of scene.effects ?? []) {
      const pen = this.penAt(effect, scene.time);
      if (effect.kind === 'burst') drawBurst(pen, effect.age, effect.swarm);
      else drawPuff(pen, effect.age);
    }
    for (const door of map.doors) this.drawDoorLabel(door, player);
    // On a linked floor the desks are right below the doors.
    if (scene.elevator?.lit && !map.linked) this.drawElevatorSign(player);
    for (const actor of scene.actors) if (actor.overlay) this.drawOverlay(actor, actor.overlay, scene.time);
    for (const spark of scene.sparks) this.drawSpark(spark);
    if (scene.marker) this.drawMarker(scene.marker, scene.time);
    // What somebody says goes around the sign and everybody's status.
    this.drawBubbles(scene.bubbles, sign ? [sign, ...statuses] : []);
  }

  /** Ground, overlay and still floor props never change, so each room is flattened once. */
  private floorFor(map: MapDef): HTMLCanvasElement {
    const cached = this.floors.get(map);
    if (cached) return cached;
    const size = this.world.tileSize;
    const canvas = document.createElement('canvas');
    canvas.width = map.width * size;
    canvas.height = map.height * size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    ctx.imageSmoothingEnabled = false;
    const drawLayer = (rows: readonly string[] | null): void => {
      if (!rows) return;
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          const char = rows[y]?.[x] ?? ' ';
          const tile = this.world.tiles[map.legend[char] ?? ''];
          if (!tile) continue;
          const image = this.images.get(tile.image);
          if (image) {
            ctx.drawImage(image, x * size, y * size, size, size);
          } else {
            ctx.fillStyle = tile.solid ? '#5b4334' : (x + y) % 2 ? '#b98d5f' : '#c0956a';
            ctx.fillRect(x * size, y * size, size, size);
          }
        }
      }
    };
    drawLayer(map.ground);
    decorateFloorBase(ctx, map, this.world);
    drawLayer(map.overlay);
    decorateFloorAO(ctx, map, this.world);
    decorateRoomFloor(ctx, map, this.world);
    for (const prop of map.props) {
      if (prop.layer !== 'floor') continue;
      const def = this.world.props[prop.type];
      const image = def && this.images.get(def.image);
      if (!def || !image) continue;
      drawStaticFloorPropShadow(ctx, prop, def, size);
      const left = Math.round(prop.x * size - def.anchorX);
      const top = Math.round(prop.y * size - def.anchorY);
      ctx.drawImage(image, left, top, def.width, def.height);
    }
    decorateRoomFloorOverlays(ctx, map, this.world);
    this.floors.set(map, canvas);
    return canvas;
  }

  private toScreen(x: number, y: number): Vec2 {
    const unit = this.world.tileSize * this.view.scale;
    return { x: Math.round(x * unit) - this.camX, y: Math.round(y * unit) - this.camY };
  }

  private drawProp(prop: PropPlacement): void {
    const def = this.world.props[prop.type];
    const image = def && this.images.get(def.image);
    if (!def || !image) return;
    const { scale } = this.view;
    const at = this.toScreen(prop.x, prop.y);
    const left = at.x - Math.round(def.anchorX * scale);
    const top = at.y - Math.round(def.anchorY * scale);
    const width = def.width * scale;
    const height = def.height * scale;
    if (left > this.view.width || top > this.view.height || left + width < 0 || top + height < 0) return;
    this.ctx.drawImage(image, left, top, width, height);
  }

  /** 40 by 60 art pixels: a brass frame, two steel doors, a call button and a lamp. */
  private drawElevator({ lit, x: left = ELEVATOR.x, foot = ELEVATOR.foot }: NonNullable<Scene['elevator']>): void {
    const { ctx } = this;
    const { scale } = this.view;
    const at = this.toScreen(left, foot);
    const box = (x: number, y: number, w: number, h: number, color: string): void => {
      ctx.fillStyle = color;
      ctx.fillRect(at.x + x * scale, at.y + y * scale, w * scale, h * scale);
    };
    box(0, -60, 40, 60, '#2b1a14');
    box(2, -58, 36, 58, '#c99a3f');
    box(3, -57, 34, 2, '#f2cf7a');
    box(8, -54, 24, 7, '#2b1a14');
    box(17, -52, 6, 3, lit ? '#7cf29a' : '#5b4334');
    box(5, -45, 30, 45, '#2b1a14');
    for (const left of [6, 21]) {
      box(left, -44, 13, 43, '#9aa7b4');
      box(left + 1, -43, 2, 41, '#c6d1db');
      box(left + 10, -43, 2, 41, '#7b8794');
    }
    box(36, -26, 2, 6, '#2b1a14');
    box(36, -24, 2, 2, lit ? '#7cf29a' : '#f2cf7a');
  }

  /** The plaque of a linked floor, on its back wall beside the elevator. Never over anybody's status. */
  private drawSign(
    { title, subtitle, x, width: tiles }: LinkedRoom['sign'],
    statuses: readonly Rect[],
    cut: number,
  ): Rect {
    const { ctx, view, dpr } = this;
    const unit = this.world.tileSize * view.scale;
    const center = this.toScreen(x, 1.5);
    const widest = tiles * unit;
    const pad = Math.round(10 * dpr);
    const room = widest - pad * 2;
    /** One line if a slightly smaller size does it, else at most two, and shortened only when even that is too long. */
    const fit = (text: string, from: number, to: number): { lines: string[]; font: string; size: number } => {
      for (let size = from; size >= to; size--) {
        const font = `700 ${Math.round(size * dpr)}px ${SIGN_FONT}`;
        ctx.font = font;
        if (ctx.measureText(text).width <= room) return { lines: [text], font, size };
      }
      for (let size = from; ; size--) {
        const font = `700 ${Math.round(size * dpr)}px ${SIGN_FONT}`;
        ctx.font = font;
        const lines: string[] = [];
        for (const word of text.split(' ')) {
          const last = lines.at(-1);
          const longer = last === undefined ? word : `${last} ${word}`;
          if (last !== undefined && ctx.measureText(longer).width > room) lines.push(word);
          else lines[Math.max(lines.length - 1, 0)] = longer;
        }
        const fits = lines.length <= 2 && lines.every((line) => ctx.measureText(line).width <= room);
        if (!fits && size > to) continue;
        const shown = lines.slice(0, 2).map((line, i) => this.shorten(i === 1 ? lines.slice(1).join(' ') : line, room));
        return { lines: shown, font, size };
      }
    };
    const edge = Math.round(3 * dpr);
    const lowest = Math.min(...statuses.map((status) => status.top)) - edge * 4;
    // Nor into the part of the wall that a tall screen leaves out.
    const highest = cut * unit - this.camY + edge * 3;
    const layOut = (compact: boolean) => {
      const parts = [
        { ...fit(title, compact ? 13 : 20, compact ? 11 : 13), color: '#fff6e0' },
        { ...fit(subtitle, compact ? 11 : 13, 11), color: '#ecd6a4' },
      ];
      return parts.flatMap(({ lines, font, size, color }) =>
        (compact && lines.length > 1 ? [this.shortenIn(font, lines.join(' '), room)] : lines).map((line) => ({
          line,
          font,
          color,
          height: Math.round(size * 1.25 * dpr),
        })),
      );
    };
    const tall = (laid: readonly { height: number }[]) => laid.reduce((sum, row) => sum + row.height, 0) + pad;
    // One line each, and smaller, where the whole plaque would not fit above the statuses.
    let rows = layOut(false);
    if (tall(rows) > lowest - highest) rows = layOut(true);
    const width =
      Math.ceil(
        Math.max(
          ...rows.map(({ line, font }) => {
            ctx.font = font;
            return ctx.measureText(line).width;
          }),
        ),
      ) +
      pad * 2;
    const height = tall(rows);
    const left = Math.round(center.x - width / 2);
    const top = Math.round(Math.max(Math.min(center.y - height / 2, lowest - height), highest));
    ctx.fillStyle = '#2b1a14';
    ctx.fillRect(left - edge * 2, top - edge * 2, width + edge * 4, height + edge * 4);
    ctx.fillStyle = '#c99a3f';
    ctx.fillRect(left - edge, top - edge, width + edge * 2, height + edge * 2);
    ctx.fillStyle = '#4a2a18';
    ctx.fillRect(left, top, width, height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let y = top + pad / 2;
    for (const row of rows) {
      ctx.font = row.font;
      ctx.fillStyle = row.color;
      ctx.fillText(row.line, center.x, y + row.height / 2);
      y += row.height;
    }
    return { left: left - edge * 2, top: top - edge * 2, width: width + edge * 4, height: height + edge * 4 };
  }

  private shortenIn(font: string, text: string, widest: number): string {
    this.ctx.font = font;
    return this.shorten(text, widest);
  }

  /** The text with dots at the end when it is wider than that, in the current font. */
  private shorten(text: string, widest: number): string {
    let shown = text;
    const chars = Array.from(text);
    while (chars.length > 1 && this.ctx.measureText(shown).width > widest) {
      chars.pop();
      shown = `${chars.join('').trimEnd()}...`;
    }
    return shown;
  }

  /** The name on the front of the desk. */
  private drawPlate(actor: Actor, { name }: NonNullable<Actor['plate']>): void {
    const { ctx, view } = this;
    const dpr = this.dpr * this.labels;
    const at = this.toScreen(actor.x, actor.y + 0.95);
    const unit = this.world.tileSize * view.scale;
    ctx.font = `700 ${Math.round(14 * dpr)}px ${UI_FONT}`;
    const shown = this.shorten(name, 2.6 * unit - 16 * dpr);
    const width = Math.ceil(ctx.measureText(shown).width + 16 * dpr);
    const height = Math.round(22 * dpr);
    const left = Math.round(at.x - width / 2);
    const top = Math.round(at.y - height / 2);
    ctx.fillStyle = '#3a2418';
    ctx.fillRect(left - 2 * dpr, top - 2 * dpr, width + 4 * dpr, height + 4 * dpr);
    ctx.fillStyle = '#fbeccb';
    ctx.fillRect(left, top, width, height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#3a2418';
    ctx.fillText(shown, left + width / 2, top + height / 2 + dpr * 0.5);
  }

  /** The sign hangs below the doors, so it covers neither the light nor the team signs beside it. */
  private drawElevatorSign(player: Vec2): void {
    const dx = Math.max(ELEVATOR.x - player.x, 0, player.x - (ELEVATOR.x + ELEVATOR.width));
    const distance = Math.hypot(dx, Math.max(player.y - ELEVATOR.foot, 0));
    // Up close the marker shows the name already.
    if (distance < 1.6) return;
    const at = this.toScreen(ELEVATOR.x + ELEVATOR.width / 2, ELEVATOR.foot + 0.3);
    this.drawTag('Elevator', at.x, at.y, 1);
  }

  /** 20 by 15 art pixels, in the style of the laptop on the spare desk. */
  private drawLaptop(laptop: DeskLaptop): void {
    const { ctx } = this;
    const { scale } = this.view;
    const at = this.toScreen(laptop.x, laptop.y);
    at.x += Math.round(laptop.offset.x * scale);
    at.y += Math.round(laptop.offset.y * scale);
    const box = (x: number, y: number, w: number, h: number, color: string): void => {
      ctx.fillStyle = color;
      ctx.fillRect(at.x + x * scale, at.y + y * scale, w * scale, h * scale);
    };
    box(-8, -15, 16, 12, '#2b1a14');
    box(-7, -14, 14, 10, '#38bdf8');
    box(-7, -14, 14, 1, '#7dd3fc');
    box(-5, -11, 6, 1, '#f0f9ff');
    box(-5, -9, 9, 1, '#f0f9ff');
    box(-5, -7, 4, 1, '#f0f9ff');
    box(-10, -4, 20, 4, '#2b1a14');
    box(-9, -3, 18, 2, '#94a3b8');
  }

  private drawShadow(actor: Actor, sample: ActorAnimSample): void {
    drawActorShadowDynamic(this.ctx, this.toScreen(actor.x, actor.y), this.view.scale, sample);
  }

  private drawActor(actor: Actor, sample: ActorAnimSample, mapId: string): void {
    const { ctx } = this;
    const { scale } = this.view;
    const at = this.toScreen(actor.x, actor.y);
    const shake = this.reducedMotion ? 0 : (actor.shake ?? 0);
    const lift = this.reducedMotion ? 0 : (actor.lift ?? 0);
    at.x += Math.round((shake + sample.offsetX) * scale);
    at.y += Math.round((-lift + sample.offsetY) * scale);
    const def: CharacterDef | undefined = this.world.characters[actor.id];
    const sheet = def && this.images.get(def.sheet);
    if (!def || !sheet) {
      ctx.fillStyle = actor.color;
      ctx.fillRect(at.x - 8 * scale, at.y - 20 * scale, 16 * scale, 20 * scale);
      ctx.fillStyle = '#f2c9a0';
      ctx.fillRect(at.x - 10 * scale, at.y - 38 * scale, 20 * scale, 18 * scale);
      drawActorLightingAccent(ctx, actor, at, scale, sample, mapId);
      return;
    }
    const frames = def.animations[actor.moving ? 'walk' : 'idle'][actor.facing];
    const frame = frames[sample.frameIndex % Math.max(frames.length, 1)] ?? [0, 0];
    ctx.drawImage(
      sheet,
      frame[0] * def.frameWidth,
      frame[1] * def.frameHeight,
      def.frameWidth,
      def.frameHeight,
      at.x - Math.round(def.anchorX * scale * sample.scaleX),
      at.y - Math.round(def.anchorY * scale * sample.scaleY),
      Math.round(def.frameWidth * scale * sample.scaleX),
      Math.round(def.frameHeight * scale * sample.scaleY),
    );
    drawActorLightingAccent(ctx, actor, at, scale, sample, mapId);
  }

  private drawFrame(def: SheetDef, frame: readonly [number, number] | undefined, at: Vec2): boolean {
    const image = this.whipArt?.images.get(def.sheet);
    if (!image || !frame) return false;
    const { scale } = this.view;
    this.ctx.drawImage(
      image,
      frame[0] * def.frameWidth,
      frame[1] * def.frameHeight,
      def.frameWidth,
      def.frameHeight,
      at.x - Math.round(def.anchorX * scale),
      at.y - Math.round(def.anchorY * scale),
      def.frameWidth * scale,
      def.frameHeight * scale,
    );
    return true;
  }

  private drawSwing(player: Actor, time: number, sample: ActorAnimSample, mapId: string): void {
    const art = this.whipArt?.player;
    const at = this.toScreen(player.x, player.y);
    if (art) {
      const frames = art.animations[player.facing];
      const index = swingFrame(frames.length, art.crackFrame, time, CRACK_AT, SWING_TIME);
      if (this.drawFrame(art, frames[index], at)) return;
    }
    if (player.facing !== 'up') this.drawActor(player, sample, mapId);
    this.drawLash(player.facing, time, at);
    if (player.facing === 'up') this.drawActor(player, sample, mapId);
  }

  /** A plain curve, curled up behind the shoulder until the crack. */
  private drawLash(facing: Facing, time: number, at: Vec2): void {
    const { ctx } = this;
    const { scale } = this.view;
    const dx = facing === 'left' ? -1 : facing === 'right' ? 1 : 0;
    const dy = facing === 'up' ? -1 : facing === 'down' ? 1 : 0;
    const reach = time < CRACK_AT ? -22 : 58 * (1 - ((time - CRACK_AT) / (SWING_TIME - CRACK_AT)) * 0.6);
    const hand = { x: at.x + (dx * 8 + (dx ? 0 : 9)) * scale, y: at.y - 20 * scale };
    ctx.strokeStyle = '#6b3a1e';
    ctx.lineWidth = 2 * scale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hand.x, hand.y);
    ctx.quadraticCurveTo(
      hand.x + dx * reach * 0.5 * scale,
      hand.y + (dy * reach * 0.5 - 22) * scale,
      hand.x + dx * reach * scale,
      hand.y + dy * reach * scale,
    );
    ctx.stroke();
  }

  private penAt({ x, y }: Vec2, time: number): Pen {
    return { ctx: this.ctx, scale: this.view.scale, at: this.toScreen(x, y), time, still: this.reducedMotion };
  }

  /** Everything the live status adds on top of a coworker. */
  private drawLive(actor: Actor, time: number): void {
    const { work, mood } = actor;
    if (!work && !mood) return;
    const pen = this.penAt(actor, time);
    const height = this.characterHeight(actor.id) - HEAD_GAP + 2;
    // On a linked floor the status in words takes the place of the pictures above the head.
    const free = !actor.overlay && !actor.plate;
    if (work) {
      if (work.swarm > 0 || work.busy) drawTyping(pen, work.swarm, work.busy);
      drawSwarm(pen, work.swarm, work.busy, true);
      if (free) drawWorkBadge(pen, height, work.swarm, work.busy);
    } else if (mood && free) drawMood(pen, height, mood.picture, mood.phase);
  }

  private statusFont(): string {
    return `700 ${Math.round(13 * this.dpr * this.labels)}px ${UI_FONT}`;
  }

  /** Where the status of somebody on a linked floor goes, just above the head, and what it says. */
  private statusBox(actor: Actor, { working, swarm }: NonNullable<Actor['plate']>): StatusBox {
    const { ctx, view } = this;
    const dpr = this.dpr * this.labels;
    const at = this.toScreen(actor.x, actor.y);
    const text = working ? (swarm > 0 ? `Working x${swarm}` : 'Working') : 'On a break';
    ctx.font = this.statusFont();
    const width = Math.ceil(ctx.measureText(text).width + 27 * dpr);
    const height = Math.round(22 * dpr);
    const head = at.y - (this.characterHeight(actor.id) - HEAD_GAP) * view.scale;
    // Kept whole where the desk under it is at the very edge of the screen.
    const inside = Math.min(Math.max(at.x - width / 2, 2 * dpr), view.width - width - 2 * dpr);
    const left = at.x >= 0 && at.x <= view.width ? inside : at.x - width / 2;
    return { left: Math.round(left), top: Math.round(head - height - 4 * dpr), width, height, text, working };
  }

  private drawStatus({ left, top, width, height, text, working }: StatusBox): void {
    const { ctx } = this;
    const dpr = this.dpr * this.labels;
    const edge = Math.round(2 * dpr);
    ctx.fillStyle = working ? '#2f4e25' : '#6b4a2e';
    ctx.fillRect(left - edge, top, width + edge * 2, height);
    ctx.fillRect(left, top - edge, width, height + edge * 2);
    ctx.fillStyle = working ? '#e3f4d3' : '#fbeccb';
    ctx.fillRect(left, top, width, height);
    const dot = Math.round(7 * dpr);
    ctx.fillStyle = working ? '#3f8f3c' : '#b98d5f';
    ctx.fillRect(left + Math.round(8 * dpr), top + Math.round((height - dot) / 2), dot, dot);
    ctx.font = this.statusFont();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = working ? '#23401b' : '#5a3b22';
    ctx.fillText(text, left + Math.round(20 * dpr), top + height / 2 + dpr * 0.5);
  }

  private drawOverlay(actor: Actor, name: OverlayName, time: number): void {
    const { scale } = this.view;
    const at = this.toScreen(actor.x, actor.y);
    at.y -= Math.round((this.characterHeight(actor.id) - HEAD_GAP + (actor.lift ?? 0)) * scale);
    const art = this.whipArt?.overlays[name];
    if (art && this.drawFrame(art, art.frames[Math.floor(time * OVERLAY_FPS) % art.frames.length], at)) return;
    this.drawTag(OVERLAY_TEXT[name], at.x, at.y - 10 * scale, 1);
  }

  private drawSpark(spark: Spark): void {
    const { ctx } = this;
    const { scale } = this.view;
    const at = this.toScreen(spark.x, spark.y);
    at.y -= Math.round(spark.lift * scale);
    const progress = Math.min(spark.age / SPARK_TIME, 1);
    const art = this.whipArt?.spark;
    if (art) {
      const index = Math.min(Math.floor(progress * art.frames.length), art.frames.length - 1);
      if (this.drawFrame(art, art.frames[index], at)) return;
    }
    ctx.globalAlpha = 1 - progress;
    ctx.fillStyle = '#ffd95e';
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      const distance = (4 + progress * 12) * scale;
      const side = (i % 2 ? 2 : 4) * scale;
      ctx.fillRect(
        Math.round(at.x + Math.cos(angle) * distance - side / 2),
        Math.round(at.y + Math.sin(angle) * distance - side / 2),
        side,
        side,
      );
    }
    ctx.globalAlpha = 1;
  }

  private drawBubbles(bubbles: readonly Bubble[], taken: readonly Rect[]): void {
    if (bubbles.length === 0) return;
    const { dpr } = this;
    const hud = this.hud().map(({ left, top, width, height }) => ({
      left: left * dpr,
      top: top * dpr,
      width: width * dpr,
      height: height * dpr,
    }));
    const placed: Rect[] = [...taken];
    for (const bubble of bubbles) placed.push(this.drawBubble(bubble, hud, placed));
  }

  private drawBubble(bubble: Bubble, hud: readonly Rect[], others: readonly Rect[]): Rect {
    const { ctx, dpr, view } = this;
    const at = this.toScreen(bubble.x, bubble.y);
    const size = Math.round(14 * dpr);
    ctx.font = `700 ${size}px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const margin = Math.round(8 * dpr);
    const widest = Math.min(190 * dpr, view.width - margin * 4);
    const lines: string[] = [];
    for (const word of bubble.text.split(' ')) {
      const last = lines.at(-1);
      const longer = last === undefined ? word : `${last} ${word}`;
      if (last !== undefined && ctx.measureText(longer).width > widest) lines.push(word);
      else lines[Math.max(lines.length - 1, 0)] = longer;
    }
    const lineHeight = Math.round(size * 1.25);
    const width = Math.ceil(Math.max(...lines.map((line) => ctx.measureText(line).width))) + margin * 2;
    const height = lines.length * lineHeight + margin;
    const tail = Math.round(7 * dpr);
    const edge = Math.round(2 * dpr);
    const headTop = at.y - (bubble.lift - HEAD_GAP) * view.scale;
    const speakerTop = headTop - OVERLAY_ROOM * view.scale;
    const { left, top, tail: side } = placeBubble(width, height, {
      width: view.width,
      height: view.height,
      gap: margin,
      speaker: {
        left: at.x - SPEAKER_HALF * view.scale,
        top: speakerTop,
        width: SPEAKER_HALF * 2 * view.scale,
        height: at.y - speakerTop,
      },
      hud,
      others,
    });
    // The tail points at the head, as far as its side of the bubble reaches.
    const tipX = Math.min(Math.max(at.x, left + tail * 2), left + width - tail * 2);
    const tipY = Math.min(Math.max(headTop, top + tail * 2), top + height - tail * 2);

    ctx.globalAlpha = Math.min(Math.max(bubble.secondsLeft / BUBBLE_FADE, 0), 1);
    for (const [grow, color] of [[edge, '#3a2418'], [0, '#fff7e2']] as const) {
      ctx.fillStyle = color;
      ctx.fillRect(left - grow, top - grow, width + grow * 2, height + grow * 2);
      if (side === 'none') continue;
      const half = tail + grow;
      const base = grow || -1;
      ctx.beginPath();
      if (side === 'bottom' || side === 'top') {
        const out = side === 'bottom' ? 1 : -1;
        const y = side === 'bottom' ? top + height : top;
        ctx.moveTo(tipX - half, y + out * base);
        ctx.lineTo(tipX + half, y + out * base);
        ctx.lineTo(tipX, y + out * half);
      } else {
        const out = side === 'right' ? 1 : -1;
        const x = side === 'right' ? left + width : left;
        ctx.moveTo(x + out * base, tipY - half);
        ctx.lineTo(x + out * base, tipY + half);
        ctx.lineTo(x + out * half, tipY);
      }
      ctx.fill();
    }
    ctx.fillStyle = '#3a2418';
    lines.forEach((line, i) => ctx.fillText(line, left + width / 2, top + margin / 2 + lineHeight * (i + 0.5)));
    ctx.globalAlpha = 1;
    return { left, top, width, height };
  }

  private drawTag(text: string, centerX: number, centerY: number, alpha: number): void {
    const { ctx, dpr, view } = this;
    const size = Math.round(14 * dpr);
    ctx.font = `700 ${size}px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const width = Math.ceil(ctx.measureText(text).width) + Math.round(16 * dpr);
    const height = size + Math.round(10 * dpr);
    const margin = Math.round(6 * dpr);
    const left = Math.round(Math.min(Math.max(centerX - width / 2, margin), view.width - width - margin));
    const top = Math.round(Math.min(Math.max(centerY - height / 2, margin), view.height - height - margin));
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#3a2418';
    ctx.fillRect(left - 2 * dpr, top - 2 * dpr, width + 4 * dpr, height + 4 * dpr);
    ctx.fillStyle = '#fbeccb';
    ctx.fillRect(left, top, width, height);
    ctx.fillStyle = '#3a2418';
    ctx.fillText(text, left + width / 2, top + height / 2 + dpr * 0.5);
    ctx.globalAlpha = 1;
  }

  private drawDoorLabel(door: DoorDef, player: Vec2): void {
    const dx = Math.max(door.x - player.x, 0, player.x - (door.x + door.w));
    const dy = Math.max(door.y - player.y, 0, player.y - (door.y + door.h));
    const alpha = Math.min((DOOR_LABEL_RANGE - Math.hypot(dx, dy)) / 0.8, 1);
    if (alpha <= 0 || !door.label) return;
    // Exits at the bottom get their sign below, otherwise it would cover the player.
    const below = door.facing === 'down';
    const at = this.toScreen(door.x + door.w / 2, below ? door.y + door.h + 0.3 : door.y - 0.3);
    this.drawTag(door.label, at.x, at.y, alpha);
  }

  private drawMarker(marker: Marker, time: number): void {
    const { ctx } = this;
    const { scale } = this.view;
    const at = this.toScreen(marker.x, marker.y);
    if (marker.symbol === 'none') {
      this.drawTag(marker.label, at.x, at.y - (marker.lift - HEAD_GAP + OVERLAY_ROOM + 6) * scale, 1);
      return;
    }
    const bob = Math.round(Math.sin(time * 5) * 1.5 * scale);
    const box = (x: number, y: number, w: number, h: number, color: string): void => {
      ctx.fillStyle = color;
      ctx.fillRect(at.x + x * scale, at.y + (y - marker.lift) * scale + bob, w * scale, h * scale);
    };
    box(-9, -14, 18, 12, '#3a2418');
    box(-8, -15, 16, 14, '#3a2418');
    box(-8, -13, 16, 10, '#fff7e2');
    box(-7, -14, 14, 12, '#fff7e2');
    box(-2, -1, 4, 2, '#3a2418');
    box(-1, -2, 2, 2, '#fff7e2');
    if (marker.symbol === 'new') {
      box(-1, -12, 2, 5, '#d9542b');
      box(-1, -5, 2, 2, '#d9542b');
    } else if (marker.symbol === 'talk') {
      for (const x of [-5, -1, 3]) box(x, -9, 2, 2, '#3a2418');
    } else if (marker.symbol === 'laptop') {
      box(-5, -12, 10, 6, '#3a2418');
      box(-4, -11, 8, 4, '#38bdf8');
      box(-6, -5, 12, 2, '#3a2418');
    } else {
      box(-4, -12, 6, 1, '#3a2418');
      box(-4, -7, 6, 1, '#3a2418');
      box(-5, -11, 1, 4, '#3a2418');
      box(2, -11, 1, 4, '#3a2418');
      box(3, -6, 1, 1, '#3a2418');
      box(4, -5, 1, 1, '#3a2418');
    }
    this.drawTag(marker.label, at.x, at.y - (marker.lift + 22) * scale, 1);
  }
}
