const MEDIA_REF = /!\[([^\]]*)\]\(media:([a-f0-9]{64})\)/g;

export function mediaRef(id: string, alt = ''): string {
  return `![${alt}](media:${id})`;
}

export function extractMediaIds(md: string): string[] {
  return [...md.matchAll(MEDIA_REF)].map((m) => m[2] as string);
}

/** Rewrites each media reference, e.g. to a blob URL for rendering. */
export function replaceMediaRefs(md: string, fn: (id: string, alt: string) => string): string {
  return md.replace(MEDIA_REF, (_m, alt: string, id: string) => fn(id, alt));
}

// The same names the Gizmo exporter gives the files in `data/media`, so a linked `data/` folder holds one copy of each image.
const EXT_BY_MIME: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
};
const MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
};
const MEDIA_FILE = /^([a-f0-9]{64})(?:\.([a-z0-9]+))?$/i;

/** `<sha256>.<ext>`: the file an image is kept in next to a backup. A type without a known extension gets `.bin`. */
export function mediaFileName(id: string, mime: string): string {
  const type = mime.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return `${id}.${EXT_BY_MIME[type] ?? 'bin'}`;
}

/** The image id (lower case) and extension in a file name such as `<sha256>.png`; `undefined` for any other name. */
export function parseMediaFileName(name: string): { id: string; ext: string } | undefined {
  const match = MEDIA_FILE.exec(name);
  return match
    ? { id: (match[1] as string).toLowerCase(), ext: (match[2] ?? '').toLowerCase() }
    : undefined;
}

/** The image type a file extension stands for, or `undefined` when it is not a known image type. */
export function mimeForMediaExtension(ext: string): string | undefined {
  return MIME_BY_EXT[ext.toLowerCase()];
}
