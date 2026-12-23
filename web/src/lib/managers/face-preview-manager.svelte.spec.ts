import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { createFacePreviewManager, type FacePreviewStorage } from '#lib/managers/face-preview-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { findPersonPhoto, type PersonPhotoResult } from '#lib/utils/person-photo.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';

vi.mock(import('#lib/utils/person-photo.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, findPersonPhoto: vi.fn(actual.findPersonPhoto) };
});

const startTime = new Date('2026-01-01T00:00:00Z');
const HOVER_INTENT_MS = 200;

const busy = { photo: null, failure: 'busy' } as const;
const photo = {
  src: 'photo.jpg',
  box: { x: 1, y: 2, width: 3, height: 4 } as { x: number; y: number; width: number; height: number } | null,
};

const LOOKUPS_KEY = 'face-preview-lookups-v1';
const SAVE_DELAY_MS = 2000;
const DAY_MS = 86_400_000;

const memoryStorage = (initial?: string) => {
  const data = new Map<string, string>(initial === undefined ? [] : [[LOOKUPS_KEY, initial]]);
  const storage = {
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void data.set(key, value)),
    removeItem: vi.fn((key: string) => void data.delete(key)),
  } satisfies FacePreviewStorage;
  const saved = (): Record<string, { updatedAt?: string; savedAt: number; photo: typeof photo }> =>
    JSON.parse(data.get(LOOKUPS_KEY) ?? '{}');
  return { storage, saved };
};

// Lookups that stay open until the test settles them itself.
const pendingLookups = ({ rejectOnAbort = false } = {}) => {
  const lookups: { personId: string; signal?: AbortSignal; settle: (result: PersonPhotoResult) => void }[] = [];
  vi.mocked(findPersonPhoto).mockImplementation(
    (personId, { signal }) =>
      new Promise((settle, reject) => {
        lookups.push({ personId, signal, settle });
        if (rejectOnAbort) {
          signal?.addEventListener('abort', () => reject(signal.reason));
        }
      }),
  );
  return lookups;
};

describe('facePreviewManager', () => {
  let manager: ReturnType<typeof createFacePreviewManager>;
  let store: ReturnType<typeof memoryStorage>;

  // Simulates a new page load: a fresh manager over the same storage.
  const reload = (next = store) => {
    manager.enabled = false;
    store = next;
    manager = createFacePreviewManager(store.storage);
    manager.enabled = true;
  };

  // The manager learns a person's updatedAt (the person's version) when its face element is observed. The element is
  // not attached to the page, so nothing is preloaded.
  const track = (personId: string, updatedAt?: string) =>
    manager.observe(document.createElement('div'), personId, updatedAt);

  const hover = async (personId: string) => {
    manager.show(personId, 0, 0);
    await vi.advanceTimersByTimeAsync(HOVER_INTENT_MS);
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(startTime);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.mocked(findPersonPhoto).mockReset();
    store = memoryStorage();
    manager = createFacePreviewManager(store.storage);
    manager.enabled = true;
  });

  afterEach(() => {
    manager.enabled = false;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test('hovering during a server backoff does not extend the backoff', async ({ api }) => {
    api.on({ searchAssets: () => ({ status: 502, json: { message: 'Bad gateway', statusCode: 502 } }) });
    const personId = factory.person().id;

    await hover(personId);
    await vi.waitFor(() => expect(manager.hovered?.view.status).toBe('unreachable'));
    expect(api.searchAssets.calls).toHaveLength(1);

    vi.setSystemTime(new Date(startTime.getTime() + 20_000));
    await hover(personId);
    await vi.waitFor(() => expect(manager.hovered?.view.status).toBe('unreachable'));
    expect(api.searchAssets.calls).toHaveLength(1);

    vi.setSystemTime(new Date(startTime.getTime() + 31_000));
    await hover(personId);
    await vi.waitFor(() => expect(api.searchAssets.calls).toHaveLength(2));
    // Wait for the 502 (bad gateway) error to be handled, so it is not recorded after the test has ended.
    await vi.waitFor(() => expect(manager.hovered?.view.status).toBe('unreachable'));
  });

  test('hovering while a person is parked as busy does not extend the park', async () => {
    vi.mocked(findPersonPhoto).mockResolvedValueOnce(busy).mockResolvedValueOnce({ photo });
    const personId = factory.person().id;

    await hover(personId);
    await vi.waitFor(() => expect(manager.hovered?.view.status).toBe('busy'));
    expect(findPersonPhoto).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date(startTime.getTime() + 200_000));
    await hover(personId);
    await vi.waitFor(() => expect(manager.hovered?.view.status).toBe('busy'));
    expect(findPersonPhoto).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date(startTime.getTime() + 301_000));
    await hover(personId);
    await vi.waitFor(() => expect(findPersonPhoto).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(photo));
  });

  test('retries a failed preview once the backoff ends while the pointer stays on the face', async () => {
    vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo: null, failure: 'unreachable' }).mockResolvedValueOnce({
      photo,
    });

    await hover(factory.person().id);
    await vi.waitFor(() => expect(manager.hovered?.view.status).toBe('unreachable'));
    expect(findPersonPhoto).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(31_000);
    await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(photo));
    expect(findPersonPhoto).toHaveBeenCalledTimes(2);
  });

  test('retries a busy person hovered mid-park once the park ends, after the 30 s timer already fired', async () => {
    vi.mocked(findPersonPhoto).mockResolvedValueOnce(busy).mockResolvedValueOnce({ photo });
    const personId = factory.person().id;

    await hover(personId);
    await vi.waitFor(() => expect(manager.hovered?.view.status).toBe('busy'));
    manager.hide();
    // The 30 second retry timer fires while nothing is hovered, so only the hover below can set up a retry for the end
    // of the park.
    await vi.advanceTimersByTimeAsync(31_000);

    await hover(personId);
    await vi.waitFor(() => expect(manager.hovered?.view.status).toBe('busy'));
    expect(findPersonPhoto).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(270_000);
    await vi.waitFor(() => expect(findPersonPhoto).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(photo));
  });

  test('showing while typing clears a previously hovered face', async () => {
    vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo: null, failure: 'no_photo' });
    await hover(factory.person().id);
    expect(manager.hovered).toBeDefined();

    const input = document.createElement('input');
    document.body.append(input);
    input.addEventListener('keydown', (event) => manager.handleKeydown(event));
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    manager.show(factory.person().id, 0, 0);
    input.remove();

    expect(manager.hovered).toBeUndefined();
  });

  test('a field that merely keeps focus does not block previews once typing has stopped', async () => {
    vi.mocked(findPersonPhoto).mockResolvedValue({ photo });
    const input = document.createElement('input');
    document.body.append(input);
    input.addEventListener('keydown', (event) => manager.handleKeydown(event));
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));

    await vi.advanceTimersByTimeAsync(2000);
    expect(document.activeElement).toBe(input);
    await hover(factory.person().id);
    input.remove();

    expect(manager.hovered?.view).toBeDefined();
    expect(findPersonPhoto).toHaveBeenCalledTimes(1);
  });

  test('waits for the hover intent delay before looking anything up', async () => {
    vi.mocked(findPersonPhoto).mockResolvedValue({ photo });

    manager.show(factory.person().id, 0, 0);
    await vi.advanceTimersByTimeAsync(HOVER_INTENT_MS - 1);
    expect(findPersonPhoto).not.toHaveBeenCalled();
    expect(manager.hovered).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    expect(findPersonPhoto).toHaveBeenCalledTimes(1);
    expect(manager.hovered).toBeDefined();
  });

  test('does not look anything up when the pointer leaves before the intent delay', async () => {
    manager.show(factory.person().id, 0, 0);
    await vi.advanceTimersByTimeAsync(HOVER_INTENT_MS - 1);
    manager.hide();
    await vi.advanceTimersByTimeAsync(1000);

    expect(findPersonPhoto).not.toHaveBeenCalled();
    expect(manager.hovered).toBeUndefined();
  });

  test('aborts the lookup when the hover ends or moves to another face', async () => {
    const lookups = pendingLookups();

    await hover(factory.person().id);
    expect(lookups[0].signal?.aborted).toBe(false);
    manager.hide();
    expect(lookups[0].signal?.aborted).toBe(true);

    await hover(factory.person().id);
    expect(lookups[1].signal?.aborted).toBe(false);
    manager.show(factory.person().id, 0, 0);
    expect(lookups[1].signal?.aborted).toBe(true);
  });

  test('ignores the stale result of a lookup for a face the pointer already left', async () => {
    const lookups = pendingLookups();
    const [first, second] = [factory.person().id, factory.person().id];
    await hover(first);
    await hover(second);

    lookups[0].settle({ photo });
    await vi.advanceTimersByTimeAsync(0);

    expect(manager.hovered?.personId).toBe(second);
    expect(manager.hovered?.view.status).toBe('loading');
  });

  test('an aborted lookup frees its slot and leaves no backoff or remembered result', async () => {
    const lookups = pendingLookups({ rejectOnAbort: true });
    const people = Array.from({ length: 5 }, () => factory.person().id);

    // There are more hovers than slots. Every aborted hover must release its slot, otherwise the later ones would wait.
    for (const personId of people) {
      await hover(personId);
    }
    expect(lookups).toHaveLength(5);

    await hover(people[0]);
    expect(lookups).toHaveLength(6);
    expect(manager.hovered?.view.status).toBe('loading');
  });

  test('leaving a face during the intent delay cancels the pending hover', async () => {
    const personId = factory.person().id;
    manager.show(personId, 0, 0);
    manager.hideFor(personId);
    await vi.advanceTimersByTimeAsync(1000);

    expect(findPersonPhoto).not.toHaveBeenCalled();
    expect(manager.hovered).toBeUndefined();
  });

  test('caps lookups in flight, serving the face hovered last first', async () => {
    const lookups = pendingLookups();
    const people = Array.from({ length: 5 }, () => factory.person().id);

    for (const personId of people.slice(0, 4)) {
      await hover(personId);
    }
    // The 4th hover has to wait for a free slot, because the first three still hold theirs.
    expect(lookups.map((lookup) => lookup.personId)).toEqual(people.slice(0, 3));

    // Moving on drops the waiting 4th hover. The 5th takes the first slot that becomes free.
    await hover(people[4]);
    lookups[0].settle({ photo });
    await vi.advanceTimersByTimeAsync(0);
    expect(lookups.map((lookup) => lookup.personId)).toEqual([...people.slice(0, 3), people[4]]);
  });

  test('preloading and hovering share the cap, and a hover can use the slot preloading leaves', async () => {
    const lookups = pendingLookups();
    const elements = Array.from({ length: 4 }, () => {
      const element = document.createElement('div');
      element.style.height = '10px';
      document.body.append(element);
      return element;
    });
    const people = elements.map((element) => {
      const { id } = factory.person();
      manager.observe(element, id);
      return id;
    });

    // At most 2 preloads run at once, however many faces are visible.
    await vi.waitFor(() => expect(lookups).toHaveLength(2));
    await vi.advanceTimersByTimeAsync(100);
    expect(lookups).toHaveLength(2);

    await hover(people[3]);
    expect(lookups).toHaveLength(3);

    for (const element of elements) {
      manager.unobserve(element);
      element.remove();
    }
  });

  test('tearing down a long grid takes linear time', () => {
    const elements = Array.from({ length: 30_000 }, () => document.createElement('div'));
    for (const element of elements) {
      manager.observe(element, factory.person().id);
    }
    const started = performance.now();
    for (const element of elements) {
      manager.unobserve(element);
    }
    // Removing this many cards must stay fast. A rescan per card (quadratic work) took over 2 seconds, the current
    // approach (linear work) takes a few milliseconds.
    expect(performance.now() - started).toBeLessThan(500);
  });

  test('remembers a person without photos for the session', async () => {
    vi.mocked(findPersonPhoto).mockResolvedValue({ photo: null, failure: 'no_photo' });
    const personId = factory.person().id;

    await hover(personId);
    await vi.waitFor(() => expect(manager.hovered?.view.status).toBe('no_photo'));
    manager.hide();
    vi.setSystemTime(new Date(startTime.getTime() + 86_400_000));
    await hover(personId);

    expect(manager.hovered?.view.status).toBe('no_photo');
    expect(findPersonPhoto).toHaveBeenCalledTimes(1);
  });

  test('remembers a person who is not ready only for a few minutes', async () => {
    vi.mocked(findPersonPhoto).mockResolvedValue({ photo: null, failure: 'not_ready' });
    const personId = factory.person().id;

    await hover(personId);
    await vi.waitFor(() => expect(manager.hovered?.view.status).toBe('not_ready'));
    manager.hide();
    vi.setSystemTime(new Date(startTime.getTime() + 240_000));
    await hover(personId);
    expect(manager.hovered?.view.status).toBe('not_ready');
    expect(findPersonPhoto).toHaveBeenCalledTimes(1);

    manager.hide();
    vi.setSystemTime(new Date(startTime.getTime() + 301_000));
    await hover(personId);
    await vi.waitFor(() => expect(findPersonPhoto).toHaveBeenCalledTimes(2));
  });

  describe('persisted lookups', () => {
    const lookUpAndSave = async (personId: string) => {
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo });
      track(personId, 'v1');
      await hover(personId);
      await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(photo));
      manager.hide();
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    };

    test('a persisted lookup is used on the next page load without any lookup', async () => {
      const personId = factory.person().id;
      await lookUpAndSave(personId);
      expect(store.storage.setItem).toHaveBeenCalledTimes(1);
      expect(findPersonPhoto).toHaveBeenCalledTimes(1);

      reload();
      track(personId, 'v1');
      await hover(personId);

      expect(manager.hovered?.view.photo).toEqual(photo);
      expect(findPersonPhoto).toHaveBeenCalledTimes(1);
    });

    test('a persisted lookup does not take an in-flight slot', async () => {
      const personId = factory.person().id;
      await lookUpAndSave(personId);
      reload();
      const lookups = pendingLookups();
      for (const other of Array.from({ length: 3 }, () => factory.person().id)) {
        await hover(other);
      }
      expect(lookups).toHaveLength(3);

      track(personId, 'v1');
      await hover(personId);

      expect(manager.hovered?.view.photo).toEqual(photo);
      expect(lookups).toHaveLength(3);
    });

    test('ignores a persisted lookup when the person has been updated', async () => {
      const personId = factory.person().id;
      await lookUpAndSave(personId);

      reload();
      track(personId, 'v2');
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo: { ...photo, src: 'new.jpg' } });
      await hover(personId);

      await vi.waitFor(() => expect(manager.hovered?.view.photo?.src).toBe('new.jpg'));
      expect(findPersonPhoto).toHaveBeenCalledTimes(2);
    });

    test('ignores a persisted lookup that is a day old', async () => {
      const personId = factory.person().id;
      await lookUpAndSave(personId);
      const { savedAt } = store.saved()[personId];

      reload();
      track(personId, 'v1');
      // The lookup starts one hover intent delay after show() is called.
      vi.setSystemTime(new Date(savedAt + DAY_MS - HOVER_INTENT_MS - 1));
      await hover(personId);
      expect(manager.hovered?.view.photo).toEqual(photo);
      expect(findPersonPhoto).toHaveBeenCalledTimes(1);

      manager.hide();
      reload();
      track(personId, 'v1');
      vi.setSystemTime(new Date(savedAt + DAY_MS - HOVER_INTENT_MS));
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo });
      await hover(personId);
      await vi.waitFor(() => expect(findPersonPhoto).toHaveBeenCalledTimes(2));
    });

    test('does not persist failures', async () => {
      const failures = ['no_photo', 'not_ready', 'busy', 'unreachable', 'unauthorized'] as const;
      for (const failure of failures) {
        vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo: null, failure });
        const personId = factory.person().id;
        track(personId, 'v1');
        await hover(personId);
        await vi.waitFor(() => expect(manager.hovered?.view.status).toBe(failure));
        // A temporary failure pauses all lookups, so move the clock past the pause before the next failure.
        vi.setSystemTime(new Date(Date.now() + 400_000));
      }
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

      expect(findPersonPhoto).toHaveBeenCalledTimes(failures.length);
      expect(store.storage.setItem).not.toHaveBeenCalled();
    });

    test('does not persist a photo without a face box, but still shows it', async () => {
      const personId = factory.person().id;
      const withoutBox = { ...photo, box: null };
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo: withoutBox });
      track(personId, 'v1');
      await hover(personId);
      await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(withoutBox));
      manager.hide();
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

      expect(store.storage.setItem).not.toHaveBeenCalled();
      // It is not stored, but it stays in memory for the rest of the session.
      await hover(personId);
      expect(manager.hovered?.view.photo).toBe(withoutBox);
      expect(findPersonPhoto).toHaveBeenCalledTimes(1);
    });

    test('keeps at most 500 lookups, dropping the oldest', async () => {
      const base = startTime.getTime() - 10_000;
      const entries = Object.fromEntries(
        Array.from({ length: 500 }, (_, index) => [`old-${index}`, { photo, updatedAt: 'v1', savedAt: base + index }]),
      );
      reload(memoryStorage(JSON.stringify(entries)));
      const personId = factory.person().id;

      await lookUpAndSave(personId);

      const saved = Object.keys(store.saved());
      expect(saved).toHaveLength(500);
      expect(saved).toContain(personId);
      expect(saved).not.toContain('old-0');
      expect(saved).toContain('old-1');
    });

    test('ignores corrupt or unavailable storage', async () => {
      for (const bad of ['{not json', '[1,2]', '{"a":{"savedAt":"x"}}', '{"a":{"photo":{"src":1},"savedAt":1}}']) {
        reload(memoryStorage(bad));
        const personId = factory.person().id;
        await lookUpAndSave(personId);
        expect(Object.keys(store.saved())).toEqual([personId]);
      }

      manager.enabled = false;
      const broken = {
        getItem: vi.fn(() => {
          throw new Error('denied');
        }),
        setItem: vi.fn(() => {
          throw new DOMException('full', 'QuotaExceededError');
        }),
        removeItem: vi.fn(() => {
          throw new Error('denied');
        }),
      };
      manager = createFacePreviewManager(broken);
      manager.enabled = true;
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo });
      const lastPerson = factory.person().id;
      track(lastPerson, 'v1');
      await hover(lastPerson);
      await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(photo));
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
      expect(broken.setItem).toHaveBeenCalledTimes(1);
    });

    test('evicts a persisted lookup whose image is missing and looks the person up again once', async () => {
      const personId = factory.person().id;
      await lookUpAndSave(personId);

      reload();
      track(personId, 'v1');
      await hover(personId);
      const restored = manager.hovered?.view.photo;
      expect(restored).toEqual(photo);

      const fresh = { src: 'fresh.jpg', box: photo.box };
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo: fresh });
      manager.reportPhotoFailed(personId, restored!);
      await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(fresh));
      expect(findPersonPhoto).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
      expect(store.saved()[personId].photo.src).toBe('fresh.jpg');

      // The fresh photo did not come from storage, so if it also fails to load, a message is shown instead of another
      // lookup.
      manager.reportPhotoFailed(personId, fresh);
      expect(manager.hovered?.view.status).toBe('photo_failed');
      expect(findPersonPhoto).toHaveBeenCalledTimes(2);
    });

    test('a fresh photo that fails to load is not restored from storage on the next hover', async () => {
      const personId = factory.person().id;
      await lookUpAndSave(personId);
      expect(store.saved()[personId]).toBeDefined();

      track(personId, 'v1');
      await hover(personId);
      manager.reportPhotoFailed(personId, manager.hovered!.view.photo!);
      expect(manager.hovered?.view.status).toBe('photo_failed');
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
      expect(store.saved()[personId]).toBeUndefined();

      // The next hover looks the person up again instead of showing the same broken photo.
      const fresh = { src: 'fresh.jpg', box: photo.box };
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo: fresh });
      manager.hide();
      await hover(personId);
      await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(fresh));
      expect(findPersonPhoto).toHaveBeenCalledTimes(2);
    });

    test('drops a persisted lookup whose image is missing when the fresh lookup finds nothing', async () => {
      const personId = factory.person().id;
      await lookUpAndSave(personId);

      reload();
      track(personId, 'v1');
      await hover(personId);
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo: null, failure: 'no_photo' });
      manager.reportPhotoFailed(personId, manager.hovered!.view.photo!);
      await vi.waitFor(() => expect(manager.hovered?.view.status).toBe('no_photo'));
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

      expect(store.saved()[personId]).toBeUndefined();
    });

    test('does not keep a photo found while the person was being updated', async () => {
      const lookups = pendingLookups();
      const personId = factory.person().id;
      track(personId, 'v1');
      await hover(personId);
      track(personId, 'v2');

      lookups[0].settle({ photo });
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

      expect(store.storage.setItem).not.toHaveBeenCalled();
      manager.hide();
      await hover(personId);
      expect(lookups).toHaveLength(2);
    });

    test('looks a person up again when their updatedAt changes while the page is open', async () => {
      const personId = factory.person().id;
      await lookUpAndSave(personId);

      track(personId, 'v2');
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo: { ...photo, src: 'new.jpg' } });
      await hover(personId);

      await vi.waitFor(() => expect(manager.hovered?.view.photo?.src).toBe('new.jpg'));
      expect(findPersonPhoto).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
      expect(store.saved()[personId]).toMatchObject({ updatedAt: 'v2', photo: { src: 'new.jpg' } });
    });

    test('neither uses nor writes persisted lookups for a person without updatedAt', async () => {
      const personId = factory.person().id;
      await lookUpAndSave(personId);
      reload();
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo });
      store.storage.setItem.mockClear();
      track(personId, undefined);
      await hover(personId);
      await vi.waitFor(() => expect(findPersonPhoto).toHaveBeenCalledTimes(2));
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

      expect(store.storage.setItem).not.toHaveBeenCalled();
    });

    test('clears persisted and remembered lookups on logout', async () => {
      const personId = factory.person().id;
      await lookUpAndSave(personId);
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo });
      const other = factory.person().id;
      track(other, 'v1');
      await hover(other);
      await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(photo));

      eventManager.emit('AuthLogout');
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

      expect(store.storage.removeItem).toHaveBeenCalledWith(LOOKUPS_KEY);
      expect(store.saved()).toEqual({});
      track(personId, 'v1');
      vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo });
      await hover(personId);
      await vi.waitFor(() => expect(findPersonPhoto).toHaveBeenCalledTimes(3));
    });

    describe('user, tabs and storage failures', () => {
      const signIn = (id: string) => eventManager.emit('AuthUserLoaded', factory.user({ id }));

      test('survives a corrupt or blocked setting in localStorage', () => {
        localStorage.setItem('face-preview-enabled', '{x');
        expect(() => createFacePreviewManager(store.storage)).not.toThrow();
        localStorage.setItem('face-preview-enabled', '5');
        expect(createFacePreviewManager(store.storage).enabled).toBe(false);
        localStorage.removeItem('face-preview-enabled');

        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
          throw new DOMException('blocked', 'SecurityError');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new DOMException('blocked', 'SecurityError');
        });
        let blocked: ReturnType<typeof createFacePreviewManager> | undefined;
        expect(() => (blocked = createFacePreviewManager(store.storage))).not.toThrow();
        blocked!.enabled = true;
        expect(blocked!.enabled).toBe(true);
      });

      test('a toggle overwrites a corrupt stored setting so it persists', () => {
        localStorage.setItem('face-preview-enabled', '{bad json');
        const toggled = createFacePreviewManager(store.storage);
        toggled.enabled = true;
        expect(localStorage.getItem('face-preview-enabled')).toBe('true');
        expect(createFacePreviewManager(store.storage).enabled).toBe(true);
        localStorage.removeItem('face-preview-enabled');
      });

      test('drops persisted lookups of another user, e.g. after a logout that emitted no event', async () => {
        signIn('user-1');
        const personId = factory.person().id;
        await lookUpAndSave(personId);
        // The same user signing in again keeps the stored lookups.
        reload();
        signIn('user-1');
        track(personId, 'v1');
        await hover(personId);
        expect(manager.hovered?.view.photo).toEqual(photo);
        expect(findPersonPhoto).toHaveBeenCalledTimes(1);

        // An external (OAuth) logout was followed by another account signing in on the same browser.
        reload();
        signIn('user-2');
        track(personId, 'v1');
        vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo });
        await hover(personId);
        await vi.waitFor(() => expect(findPersonPhoto).toHaveBeenCalledTimes(2));
        expect(store.saved()[personId]).toBeUndefined();
      });

      test('a manager created after the sign-in still drops lookups of another user', async () => {
        signIn('user-1');
        const personId = factory.person().id;
        await lookUpAndSave(personId);

        // After client-side navigation the manager is created late and never saw the sign-in event.
        authManager.setUser(factory.user({ id: 'user-2' }));
        authManager.setPreferences(factory.preferences());
        try {
          reload();
          track(personId, 'v1');
          vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo });
          await hover(personId);
          await vi.waitFor(() => expect(findPersonPhoto).toHaveBeenCalledTimes(2));
          expect(store.storage.getItem('face-preview-lookups-user')).toBe('user-2');
        } finally {
          queryClient.clear();
        }
      });

      test('merges with lookups another tab stored meanwhile', async () => {
        const first = factory.person().id;
        const second = factory.person().id;
        await lookUpAndSave(first);

        // Another tab (sharing the same storage) stores a second person while this tab still has a save pending.
        const other = createFacePreviewManager(store.storage);
        other.enabled = true;
        const third = factory.person().id;
        vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo });
        other.observe(document.createElement('div'), second, 'v1');
        other.show(second, 0, 0);
        await vi.advanceTimersByTimeAsync(HOVER_INTENT_MS);
        await vi.waitFor(() => expect(other.hovered?.view.photo).toBe(photo));
        await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
        expect(Object.keys(store.saved()).toSorted()).toEqual([first, second].toSorted());

        vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo });
        track(third, 'v1');
        await hover(third);
        await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(photo));
        await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

        expect(Object.keys(store.saved()).toSorted()).toEqual([first, second, third].toSorted());
        other.enabled = false;
      });

      test('does not write lookups back after another tab logged out', async () => {
        signIn('user-1');
        const personId = factory.person().id;
        vi.mocked(findPersonPhoto).mockResolvedValueOnce({ photo });
        track(personId, 'v1');
        await hover(personId);
        await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(photo));

        // The other tab logs out before this tab's save, which is delayed by 2 seconds.
        store.storage.removeItem(LOOKUPS_KEY);
        store.storage.removeItem('face-preview-lookups-user');
        await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

        expect(store.saved()).toEqual({});
      });

      test('looks a photo without a face box up again after a while', async () => {
        const personId = factory.person().id;
        const boxless = { ...photo, box: null };
        vi.mocked(findPersonPhoto).mockResolvedValue({ photo: boxless });
        track(personId, 'v1');
        await hover(personId);
        await vi.waitFor(() => expect(manager.hovered?.view.photo).toBe(boxless));
        manager.hide();
        await hover(personId);
        expect(findPersonPhoto).toHaveBeenCalledTimes(1);

        manager.hide();
        vi.setSystemTime(new Date(Date.now() + 60_000));
        await hover(personId);
        await vi.waitFor(() => expect(findPersonPhoto).toHaveBeenCalledTimes(2));
      });
    });
  });
});
