import { hostKind, type HostConfig } from '../guard.ts';
import type { RawResponse } from '../capture.ts';
import { isSensitiveQueryKey } from '../redact.ts';

export const URL_IN_TEXT = /https?:\/\/[^\s"'<>()[\]\\]+/g;
/** Markdown image syntax with an absolute URL: `![alt](https://...)`. */
export const MD_IMAGE = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif)$/i;

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
};
const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
};

export const urlExtension = (url: string): string | undefined => {
  try {
    return /\.([A-Za-z0-9]{2,5})$/.exec(new URL(url).pathname)?.[1]?.toLowerCase();
  } catch {
    return undefined;
  }
};

/** Maps a response content type (falling back to the URL extension) to a mime and file extension. */
export function imageType(
  contentType: string | undefined,
  url: string,
): { mime: string; ext: string } | undefined {
  const mime = contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
  const known = EXT_BY_MIME[mime];
  if (known) return { mime: mime === 'image/jpg' ? 'image/jpeg' : mime, ext: known };
  const genericBinary = mime === '' || /octet-stream/.test(mime);
  const ext = urlExtension(url);
  const fromExt = ext ? MIME_BY_EXT[ext] : undefined;
  if (genericBinary && ext && fromExt) return { mime: fromExt, ext: ext === 'jpeg' ? 'jpg' : ext };
  return undefined;
}

export function isImageUrl(url: string, config: HostConfig): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return IMAGE_EXT.test(parsed.pathname) || hostKind(parsed.hostname, config) === 'media';
}

/** Image URLs inside a string: Markdown images, plus bare/embedded URLs that look like images. */
export function findImageUrls(text: string, config: HostConfig): string[] {
  const explicit = [...text.matchAll(MD_IMAGE)].map((m) => m[2] as string);
  const bare = (text.match(URL_IN_TEXT) ?? [])
    .map((url) => url.replace(/[.,;:!?]+$/, ''))
    .filter((url) => isImageUrl(url, config));
  return [...new Set([...explicit, ...bare])];
}

export function collectMediaUrls(bodies: unknown[], config: HostConfig): string[] {
  const found = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      if (value.includes('http')) findImageUrls(value, config).forEach((u) => found.add(u));
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(visit);
    }
  };
  bodies.forEach(visit);
  return [...found];
}

export function collectDeckMediaUrls(
  responses: readonly RawResponse[],
  config: HostConfig,
): string[] {
  return collectMediaUrls(
    responses
      .filter(({ url }) => {
        try {
          const path = new URL(url).pathname;
          return (
            path === '/api/get_recently_added_cards_info' ||
            path === '/api/get_deck' ||
            path === '/api/get_decks_quiz_info' ||
            path === '/api/get_deck_study_topics' ||
            path === '/api/get_deck_popularity' ||
            /^\/data\/decks\/v1(?:\/|$)/.test(path)
          );
        } catch {
          return false;
        }
      })
      .map(({ body }) => body),
    config,
  );
}

/** Stable index key: the URL minus fragment, credentials and signature-like params. */
export function mediaKey(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  url.hash = '';
  url.username = '';
  url.password = '';
  for (const key of [...url.searchParams.keys()]) {
    if (isSensitiveQueryKey(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.toString();
}
