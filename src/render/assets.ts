export type ImageMap = Map<string, HTMLImageElement>;

const LOAD_TIMEOUT_MS = 20000;

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    // One stalled request must not keep the Play button disabled forever.
    const timer = setTimeout(() => resolve(null), LOAD_TIMEOUT_MS);
    image.onload = () => {
      clearTimeout(timer);
      resolve(image);
    };
    image.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    image.src = url;
  });
}

/** Loads every image it can. Missing files are left out of the map and reported once. */
export async function loadImages(
  paths: readonly string[],
  resolveUrl: (path: string) => string,
  onProgress: (fraction: number) => void,
): Promise<ImageMap> {
  const images: ImageMap = new Map();
  const missing: string[] = [];
  let done = 0;
  await Promise.all(
    paths.map(async (path) => {
      const image = await loadImage(resolveUrl(path));
      if (image && image.naturalWidth > 0) images.set(path, image);
      else missing.push(path);
      done += 1;
      onProgress(done / paths.length);
    }),
  );
  if (missing.length > 0) console.warn(`Missing images: ${missing.join(', ')}`);
  return images;
}
