export interface View {
  /** Canvas backing size in device pixels. */
  width: number;
  height: number;
  /** Device pixels per art pixel, always a whole number so pixels stay square. */
  scale: number;
}

const MIN_TILES_HIGH = 9;
const MIN_TILES_WIDE = 10;

/**
 * Largest whole number zoom that still shows a useful slice of the room. Short screens
 * (phones in landscape) round to nearest instead of down so characters stay readable.
 */
export function pickScale(deviceW: number, deviceH: number, tileSize: number, small: boolean): number {
  const fit = Math.min(deviceH / (tileSize * MIN_TILES_HIGH), deviceW / (tileSize * MIN_TILES_WIDE));
  return Math.max(1, small ? Math.round(fit) : Math.floor(fit));
}

/** Top left corner of the view along one axis. Rooms smaller than the view are centered. */
export function cameraAxis(focus: number, viewSize: number, mapSize: number): number {
  if (mapSize <= viewSize) return -Math.floor((viewSize - mapSize) / 2);
  return Math.min(Math.max(focus - Math.floor(viewSize / 2), 0), mapSize - viewSize);
}
