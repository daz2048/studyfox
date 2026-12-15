import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { KillSwitch, KillSwitchError, Throttle } from '../src/guard.ts';
import {
  collectDeckMediaUrls,
  collectMediaUrls,
  findImageUrls,
  imageType,
  mediaKey,
} from '../src/media/collect.ts';
import type { RawResponse } from '../src/capture.ts';
import {
  downloadMedia,
  fsMediaStore,
  loadMediaIndex,
  mediaFileName,
  saveMediaIndex,
  type FetchResult,
  type Fetcher,
  type MediaIndex,
  type MediaStore,
} from '../src/media/download.ts';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { tmpDir } from './helpers.ts';

const config = { apiHosts: ['api.example.test'], mediaHosts: ['img.example.test'] };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe('collectMediaUrls', () => {
  it('finds image URLs by extension or media host, inside nested JSON and markdown', () => {
    const urls = collectMediaUrls(
      [
        {
          cards: [
            { image: 'https://app.gizmo.ai/uploads/a.PNG?X-Amz-Signature=s' },
            { note: 'plain text https://example.org/page.html' },
            {
              md: 'see ![x](https://img.example.test/pic?id=1) and https://img.example.test/b.webp.',
            },
            { thumb: 'https://img.example.test/no-extension' },
          ],
        },
        'https://app.gizmo.ai/uploads/a.PNG?X-Amz-Signature=s',
        42,
        null,
      ],
      config,
    );
    expect(urls).toEqual([
      'https://app.gizmo.ai/uploads/a.PNG?X-Amz-Signature=s',
      'https://img.example.test/pic?id=1',
      'https://img.example.test/b.webp',
      'https://img.example.test/no-extension',
    ]);
  });

  it('does not treat ordinary links as images', () => {
    expect(findImageUrls('https://example.org/readme.txt', config)).toEqual([]);
  });

  it('collects only media from deck-owned endpoints', () => {
    const response = (url: string, body: unknown): RawResponse => ({
      seq: 1,
      url,
      pattern: url,
      method: 'POST',
      status: 200,
      capturedAt: 1,
      body,
    });
    expect(
      collectDeckMediaUrls(
        [
          response('https://api.example.test/api/get_recently_added_cards_info', {
            cards: [{ image_url: 'https://img.example.test/card.png' }],
          }),
          response('https://api.example.test/users/rpc/profile:sync_my_details', {
            image: 'https://img.example.test/profile.png',
          }),
          response('https://api.example.test/data/decks/v1/123/notes?offset=0&limit=100', {
            body: '![note](https://img.example.test/note.png)',
          }),
        ],
        config,
      ),
    ).toEqual(['https://img.example.test/card.png', 'https://img.example.test/note.png']);
  });
});

describe('mediaKey / imageType', () => {
  it('drops signature params so re-signed URLs share one index key', () => {
    const a = mediaKey('https://img.example.test/a.png?X-Amz-Signature=1&X-Amz-Expires=60&v=2#x');
    const b = mediaKey('https://img.example.test/a.png?X-Amz-Signature=2&X-Amz-Expires=90&v=2');
    expect(a).toBe('https://img.example.test/a.png?v=2');
    expect(b).toBe(a);
  });

  it('derives mime/extension from the content type, falling back to the URL for octet-stream', () => {
    expect(imageType('image/jpeg; charset=x', 'https://h.test/a')).toEqual({
      mime: 'image/jpeg',
      ext: 'jpg',
    });
    expect(imageType('application/octet-stream', 'https://h.test/a.webp')).toEqual({
      mime: 'image/webp',
      ext: 'webp',
    });
    expect(imageType('text/html', 'https://h.test/a.png')).toBeUndefined();
    expect(imageType(undefined, 'https://h.test/a')).toBeUndefined();
  });
});

function memoryStore() {
  const files = new Map<string, Uint8Array>();
  const store: MediaStore = {
    exists: async (name) => files.has(name),
    write: async (name, bytes) => void files.set(name, bytes),
  };
  return { files, store };
}

function harness(fetcher: Fetcher, index: MediaIndex = {}) {
  const { files, store } = memoryStore();
  const killSwitch = new KillSwitch();
  const sleeps: number[] = [];
  const throttle = new Throttle({ sleep: async (ms) => void sleeps.push(ms), random: () => 0 });
  const run = (urls: string[]) =>
    downloadMedia(urls, { fetcher, config, throttle, killSwitch, store, index });
  return { files, run, index, killSwitch, sleeps };
}

const ok = (body: Uint8Array, contentType = 'image/png'): FetchResult => ({
  status: 200,
  headers: { 'content-type': contentType },
  body,
});

describe('downloadMedia', () => {
  it('names files by sha256 + extension, records the index and throttles between downloads', async () => {
    const calls: string[] = [];
    const h = harness(async (url) => {
      calls.push(url);
      return ok(PNG);
    });
    const report = await h.run([
      'https://img.example.test/a.png?X-Amz-Signature=1',
      'https://img.example.test/b.png',
    ]);
    expect(report).toEqual({ downloaded: 2, skipped: 0, failures: [] });
    const hash = sha(PNG);
    expect([...h.files.keys()]).toEqual([`${hash}.png`]); // identical bytes dedupe to one file
    expect(h.index[mediaKey('https://img.example.test/a.png')]).toEqual({
      sha256: hash,
      mime: 'image/png',
      size: PNG.byteLength,
    });
    expect(calls).toHaveLength(2);
    expect(h.sleeps).toHaveLength(1); // first download is free, the second waits
  });

  it('skips images that are already indexed and on disk', async () => {
    const entry = { sha256: sha(PNG), mime: 'image/png', size: PNG.byteLength };
    const index: MediaIndex = { [mediaKey('https://img.example.test/a.png')]: entry };
    let fetched = 0;
    const h = harness(async () => {
      fetched += 1;
      return ok(PNG);
    }, index);
    h.files.set(mediaFileName(entry), PNG);
    const report = await h.run(['https://img.example.test/a.png?X-Amz-Signature=new']);
    expect(report.skipped).toBe(1);
    expect(fetched).toBe(0);
  });

  it('re-downloads when the index knows the image but the file is gone', async () => {
    const entry = { sha256: sha(PNG), mime: 'image/png', size: PNG.byteLength };
    const index: MediaIndex = { [mediaKey('https://img.example.test/a.png')]: entry };
    const h = harness(async () => ok(PNG), index);
    expect((await h.run(['https://img.example.test/a.png'])).downloaded).toBe(1);
    expect(h.files.has(mediaFileName(entry))).toBe(true);
  });

  it('records per-URL failures without stopping: bad status, non-image, off-allowlist host', async () => {
    const h = harness(async (url) => {
      if (url.includes('missing')) return { status: 404, headers: {}, body: new Uint8Array() };
      if (url.includes('html')) return ok(PNG, 'text/html');
      return ok(PNG);
    });
    const report = await h.run([
      'https://img.example.test/missing.png',
      'https://img.example.test/html.png',
      'https://evil.example.org/x.png',
      'https://img.example.test/fine.png',
    ]);
    expect(report.downloaded).toBe(1);
    expect(report.failures.map((f) => f.error)).toEqual([
      'HTTP 404',
      'not an image (text/html)',
      'blocked: host evil.example.org is not on the allowlist',
    ]);
  });

  it('follows redirects only to allowlisted hosts', async () => {
    const calls: string[] = [];
    const h = harness(async (url) => {
      calls.push(url);
      if (url === 'https://img.example.test/a.png') {
        return {
          status: 302,
          headers: { location: 'https://api.example.test/real.png' },
          body: new Uint8Array(),
        };
      }
      if (url === 'https://img.example.test/b.png') {
        return {
          status: 302,
          headers: { location: 'https://evil.example.org/x.png' },
          body: new Uint8Array(),
        };
      }
      return ok(PNG);
    });
    const report = await h.run([
      'https://img.example.test/a.png',
      'https://img.example.test/b.png',
    ]);
    expect(report.downloaded).toBe(1);
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]?.error).toMatch(/blocked/);
    expect(calls).not.toContain('https://evil.example.org/x.png');
  });

  it('stops everything when the server answers 429 or 403', async () => {
    for (const status of [429, 403]) {
      const calls: string[] = [];
      const h = harness(async (url) => {
        calls.push(url);
        return status === 429 || calls.length > 1
          ? { status, headers: {}, body: new Uint8Array() }
          : ok(PNG);
      });
      await expect(
        h.run([
          'https://img.example.test/1.png',
          'https://img.example.test/2.png',
          'https://img.example.test/3.png',
        ]),
      ).rejects.toBeInstanceOf(KillSwitchError);
      expect(h.killSwitch.tripped).toBe(true);
      expect(calls.length).toBeLessThan(3);
    }
  });
});

describe('media index and fs store', () => {
  it('round-trips the index and writes files by name', async () => {
    const dir = await tmpDir();
    const file = join(dir, 'media', 'index.json');
    expect(await loadMediaIndex(file)).toEqual({});
    const index: MediaIndex = {
      'https://h.test/a.png': { sha256: 'a'.repeat(64), mime: 'image/png', size: 1 },
    };
    await saveMediaIndex(file, index);
    expect(await loadMediaIndex(file)).toEqual(index);

    const store = fsMediaStore(join(dir, 'media'));
    expect(await store.exists('x.png')).toBe(false);
    await store.write('x.png', PNG);
    expect(await store.exists('x.png')).toBe(true);
    expect(new Uint8Array(await readFile(join(dir, 'media', 'x.png')))).toEqual(PNG);
  });
});
