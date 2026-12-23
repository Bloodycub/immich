import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { PersistedLocalStorage } from '#lib/utils/persisted.ts';
import {
  findPersonPhoto,
  isTransientFailure,
  type PersonPhoto,
  type PersonPhotoFailure,
  type PersonPhotoResult,
} from '#lib/utils/person-photo.ts';
import { browser } from '$app/env';

const HOVER_INTENT_MS = 200;
const PRELOAD_PARALLEL = 2;
// total lookups in flight (preload and hover); the hovered face may use the slot preloading leaves free
const MAX_PARALLEL = 3;
const NOT_READY_TTL_MS = 300_000;
const SERVER_BACKOFF_MS = 30_000;
const SLOW_PERSON_PARK_MS = 300_000;
const TYPING_QUIET_MS = 2000;
// successful lookups survive page loads, so a warm load or hover costs no search or face request
const ENABLED_KEY = 'face-preview-enabled';
const LOOKUPS_KEY = 'face-preview-lookups-v1';
const LOOKUPS_MAX = 500;
const LOOKUPS_TTL_MS = 86_400_000;
const LOOKUPS_SAVE_DELAY_MS = 2000;
// the user the stored lookups belong to, so another account (or an external logout) never sees them
const LOOKUPS_USER_KEY = 'face-preview-lookups-user';
// a photo without a face box is likely a failed face request: kept for a short while, then looked up again
const BOXLESS_TTL_MS = 60_000;
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock']);
const NON_TEXT_INPUT_TYPES = new Set(['checkbox', 'radio', 'button', 'submit']);

export type FacePreviewStatus = 'loading' | 'photo_failed' | PersonPhotoFailure;

export type FacePreviewView = { photo: PersonPhoto; status?: never } | { photo?: never; status: FacePreviewStatus };

export type HoveredFace = { personId: string; x: number; y: number; view: FacePreviewView };

export type FacePreviewStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

type StoredLookup = { photo: PersonPhoto; updatedAt: string; savedAt: number };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStoredLookup = (value: unknown): value is StoredLookup => {
  if (!isRecord(value) || !isRecord(value.photo)) {
    return false;
  }
  const { photo, updatedAt, savedAt } = value;
  const { src, thumbnailSrc, box } = photo;
  return (
    typeof savedAt === 'number' &&
    Number.isFinite(savedAt) &&
    typeof updatedAt === 'string' &&
    typeof src === 'string' &&
    (thumbnailSrc === undefined || typeof thumbnailSrc === 'string') &&
    (box === null || (isRecord(box) && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(box[key]))))
  );
};

const parseStored = (raw: string | null | undefined): [string, StoredLookup][] => {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : undefined;
    return (isRecord(parsed) ? Object.entries(parsed) : []).filter((entry): entry is [string, StoredLookup] =>
      isStoredLookup(entry[1]),
    );
  } catch {
    // corrupt data: nothing persisted
    return [];
  }
};

// corrupt or blocked storage must not break the importing page: the setting then lives in memory only
const createEnabledSetting = (): { current: boolean } => {
  try {
    return new PersistedLocalStorage<boolean>(ENABLED_KEY, false, {
      valid: (value): value is boolean => typeof value === 'boolean',
    });
  } catch {
    // a corrupt stored value: the first toggle overwrites it, unless storage is not writable
    let current = false;
    return {
      get current() {
        return current;
      },
      set current(value: boolean) {
        current = value;
        try {
          localStorage.setItem(ENABLED_KEY, JSON.stringify(value));
        } catch {
          // not writable: in memory only
        }
      },
    };
  }
};

const defaultStorage = () => {
  try {
    return browser ? localStorage : undefined;
  } catch {
    return undefined;
  }
};

const isEditable = (element: EventTarget | null) =>
  element instanceof HTMLElement &&
  (element.isContentEditable ||
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(element.type)));

class FacePreviewManager {
  #enabled = createEnabledSetting();
  #photos = new Map<string, PersonPhoto>();
  // photos taken from the persisted store rather than looked up, so a failed load can fall back to a fresh lookup
  #restored = new WeakSet<PersonPhoto>();
  #stored = new Map<string, StoredLookup>();
  #storedLoaded = false;
  // entries changed here since the last save; only these overwrite what another tab stored
  #dirty = new Set<string>();
  #userId: string | undefined;
  // photos kept without a face box, with the time they are looked up again
  #boxlessUntil = new WeakMap<PersonPhoto, number>();
  #saveTimer: ReturnType<typeof setTimeout> | undefined;
  #updatedAt = new Map<string, string | undefined>();
  #lookups = new Map<string, { deep: boolean; signal?: AbortSignal; result: Promise<PersonPhotoResult> }>();
  // non-transient failures (no_photo for the session, not_ready for a while), so repeated hovers don't redo the lookup
  #settled = new Map<string, { failure: 'no_photo' | 'not_ready'; until: number }>();
  #slotWaiters: (() => void)[] = [];
  #visibleFaces = new Map<string, { element: HTMLElement; top: number }>();
  #observedPeople = new Map<Element, string>();
  // observed elements per person, so tearing down a long grid does not rescan every element per card
  #observedCounts = new Map<string, number>();
  #preloaded = new Set<string>();
  #parkedUntil = new Map<string, number>();
  #backoffUntil = 0;
  #preloading = 0;
  #deepRunning = 0;
  #hoverToken = 0;
  #hoverAbort: AbortController | undefined;
  #intent: { personId: string; x: number; y: number; timer: ReturnType<typeof setTimeout> } | undefined;
  #lastKeyAt = 0;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #retryAt = 0;
  #observer: IntersectionObserver | undefined;

  hovered = $state.raw<HoveredFace>();

  #injectedStorage: FacePreviewStorage | undefined;

  constructor(storage?: FacePreviewStorage) {
    this.#injectedStorage = storage;
    if (browser && !storage) {
      addEventListener('pagehide', () => this.#save());
      // pagehide is unreliable on mobile, where the page is often just hidden
      document.addEventListener('visibilitychange', () => document.hidden && this.#save());
    }
    // lookups are tied to the signed-in user's library
    eventManager.on({
      AuthLogout: () => this.#clearLookups(),
      AuthLogin: ({ userId }) => this.#setUser(userId),
      AuthUserLoaded: ({ id }) => this.#setUser(id),
    });
  }

  get enabled() {
    return this.#enabled.current;
  }

  // no hover on touch-only devices, so there is nothing to preview
  get supported() {
    return !browser || !matchMedia('(hover: none)').matches;
  }

  set enabled(value: boolean) {
    try {
      this.#enabled.current = value;
    } catch {
      // storage refused the write: the setting lives in memory only
      this.#enabled = { current: value };
    }
    if (value) {
      this.#preloaded.clear();
      this.#settled.clear();
      this.#pump();
    } else {
      this.hide();
      clearTimeout(this.#retryTimer);
      this.#retryTimer = undefined;
    }
  }

  show(personId: string, x: number, y: number) {
    this.hide();
    if (!this.enabled || this.#isTyping() || !document.hasFocus()) {
      return;
    }
    // nothing is looked up or loaded until the pointer has rested on the face
    const timer = setTimeout(() => {
      const intent = this.#intent;
      this.#intent = undefined;
      if (intent) {
        this.#start(intent.personId, intent.x, intent.y);
      }
    }, HOVER_INTENT_MS);
    this.#intent = { personId, x, y, timer };
  }

  move(x: number, y: number) {
    if (this.hovered) {
      this.hovered = { ...this.hovered, x, y };
    } else if (this.#intent) {
      this.#intent.x = x;
      this.#intent.y = y;
    }
  }

  hide() {
    clearTimeout(this.#intent?.timer);
    this.#intent = undefined;
    this.#hoverAbort?.abort();
    this.#hoverAbort = undefined;
    this.#hoverToken++;
    this.hovered = undefined;
  }

  hideFor(personId: string) {
    if (this.hovered?.personId === personId || this.#intent?.personId === personId) {
      this.hide();
    }
  }

  reportPhotoFailed(personId: string, photo: PersonPhoto) {
    if (this.#photos.get(personId) === photo) {
      this.#photos.delete(personId);
      this.#preloaded.delete(personId);
      // a stored copy would be restored by the next hover and fail the same way
      this.#forget(personId);
      if (this.#restored.has(photo)) {
        // the stored photo is gone; look it up afresh once (the new photo is not restored, so this cannot loop)
        if (this.hovered?.personId === personId) {
          this.#start(personId, this.hovered.x, this.hovered.y);
        }
        return;
      }
    }
    if (this.hovered?.personId === personId) {
      this.hovered = { ...this.hovered, view: { status: 'photo_failed' } };
    }
  }

  handleKeydown(event: KeyboardEvent) {
    const isShortcut = (event.ctrlKey || event.metaKey) && !event.getModifierState('AltGraph');
    if (MODIFIER_KEYS.has(event.key) || isShortcut) {
      return;
    }
    if (isEditable(event.target)) {
      this.#lastKeyAt = Date.now();
    }
    this.hide();
  }

  handlePointerMove(event: PointerEvent) {
    if (!this.enabled || event.pointerType === 'touch') {
      return;
    }
    const face = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-person-id]') : null;
    const personId = face?.dataset.personId;
    if (!personId) {
      this.hide();
      return;
    }
    if ((this.hovered ?? this.#intent)?.personId === personId) {
      this.move(event.clientX, event.clientY);
    } else {
      this.show(personId, event.clientX, event.clientY);
    }
  }

  handlePointerOut(event: PointerEvent) {
    if (!event.relatedTarget) {
      this.hide();
    }
  }

  observe(element: HTMLElement, personId: string, updatedAt?: string) {
    if (this.#updatedAt.has(personId) && this.#updatedAt.get(personId) !== updatedAt) {
      // the person changed, so what was found for the old version may no longer be right
      this.#photos.delete(personId);
      this.#settled.delete(personId);
      this.#preloaded.delete(personId);
      this.#forget(personId);
    }
    this.#updatedAt.set(personId, updatedAt);
    const previous = this.#observedPeople.get(element);
    if (previous !== undefined) {
      this.#uncount(previous);
    }
    this.#observedPeople.set(element, personId);
    this.#observedCounts.set(personId, (this.#observedCounts.get(personId) ?? 0) + 1);
    this.#getObserver()?.observe(element);
  }

  unobserve(element: HTMLElement) {
    const personId = this.#observedPeople.get(element);
    this.#observedPeople.delete(element);
    if (personId) {
      this.#uncount(personId);
    }
    this.#observer?.unobserve(element);
    if (personId && this.#visibleFaces.get(personId)?.element === element) {
      this.#visibleFaces.delete(personId);
    }
    // kept while something is remembered about the person, so a later change is still noticed
    if (
      personId &&
      !this.#photos.has(personId) &&
      !this.#settled.has(personId) &&
      !this.#observedCounts.has(personId)
    ) {
      this.#updatedAt.delete(personId);
    }
  }

  #uncount(personId: string) {
    const count = (this.#observedCounts.get(personId) ?? 0) - 1;
    if (count > 0) {
      this.#observedCounts.set(personId, count);
    } else {
      this.#observedCounts.delete(personId);
    }
  }

  #start(personId: string, x: number, y: number) {
    this.#hoverAbort?.abort();
    const abort = (this.#hoverAbort = new AbortController());
    const token = ++this.#hoverToken;
    const photo = this.#cachedPhoto(personId);
    this.hovered = { personId, x, y, view: photo ? { photo } : { status: 'loading' } };
    if (photo) {
      return;
    }

    void this.#lookup(personId, true, abort.signal)
      .then((result) => {
        this.#recordFailure(personId, result);
        if (token !== this.#hoverToken || !this.hovered) {
          return;
        }
        this.hovered = {
          ...this.hovered,
          view: result.photo ? { photo: result.photo } : { status: result.failure },
        };
      })
      .catch(() => {
        // aborted: the hover ended or moved on
      });
  }

  #isTyping() {
    // only recent key presses count: a field that merely keeps focus (e.g. a search bar) must not block previews
    return Date.now() - this.#lastKeyAt < TYPING_QUIET_MS;
  }

  #getObserver() {
    if (!browser) {
      return;
    }
    this.#observer ??= new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting, boundingClientRect } of entries) {
          const personId = this.#observedPeople.get(target);
          if (!personId || !(target instanceof HTMLElement)) {
            continue;
          }
          if (isIntersecting) {
            this.#visibleFaces.set(personId, { element: target, top: boundingClientRect.top });
          } else if (this.#visibleFaces.get(personId)?.element === target) {
            this.#visibleFaces.delete(personId);
          }
        }
        this.#pump();
      },
      { rootMargin: '0px' },
    );
    return this.#observer;
  }

  #lookup(personId: string, deep: boolean, signal?: AbortSignal): Promise<PersonPhotoResult> {
    const photo = this.#cachedPhoto(personId);
    if (photo) {
      return Promise.resolve({ photo });
    }
    const settled = this.#settled.get(personId);
    if (settled && settled.until > Date.now()) {
      return Promise.resolve({ photo: null, failure: settled.failure });
    }

    const inFlight = this.#lookups.get(personId);
    if (inFlight && !inFlight.signal?.aborted) {
      if (inFlight.deep || !deep) {
        return inFlight.result;
      }
      return inFlight.result.then((result) => (result.photo ? result : this.#lookup(personId, true, signal)));
    }
    if (deep && Date.now() < this.#backoffUntil) {
      return Promise.resolve({ photo: null, failure: 'unreachable' });
    }
    if (deep && Date.now() < (this.#parkedUntil.get(personId) ?? 0)) {
      return Promise.resolve({ photo: null, failure: 'busy' });
    }

    const updatedAt = this.#updatedAt.get(personId);
    const result: Promise<PersonPhotoResult> = this.#find(personId, deep, signal)
      .then((found) => {
        if (found.photo) {
          // a person updated mid-lookup: the photo may be for the old version, so it is shown but not kept
          if (this.#updatedAt.get(personId) === updatedAt) {
            this.#photos.set(personId, found.photo);
            if (found.photo.box === null) {
              this.#boxlessUntil.set(found.photo, Date.now() + BOXLESS_TTL_MS);
            }
            this.#persist(personId, found.photo, updatedAt);
          }
        } else if (found.failure === 'no_photo') {
          this.#settled.set(personId, { failure: found.failure, until: Infinity });
        } else if (found.failure === 'not_ready' && deep) {
          // a light lookup checks fewer candidates, so only a deep one is conclusive
          this.#settled.set(personId, { failure: found.failure, until: Date.now() + NOT_READY_TTL_MS });
        }
        return found;
      })
      .finally(() => {
        if (this.#lookups.get(personId)?.result === result) {
          this.#lookups.delete(personId);
        }
      });
    this.#lookups.set(personId, { deep, signal, result });
    return result;
  }

  // preloads take their slot in #pump; a hover lookup takes (or waits for) one here
  async #find(personId: string, deep: boolean, signal?: AbortSignal) {
    if (!deep) {
      return findPersonPhoto(personId, { deep });
    }
    await this.#acquireSlot(signal);
    try {
      return await findPersonPhoto(personId, { deep, signal });
    } finally {
      this.#deepRunning--;
      this.#drain();
      this.#pump();
    }
  }

  #acquireSlot(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.#preloading + this.#deepRunning < MAX_PARALLEL) {
      this.#deepRunning++;
      return;
    }
    return new Promise<void>((resolve, reject) => {
      const waiter = () => {
        signal?.removeEventListener('abort', onAbort);
        this.#deepRunning++;
        resolve();
      };
      const onAbort = () => {
        this.#slotWaiters = this.#slotWaiters.filter((candidate) => candidate !== waiter);
        reject(signal?.reason);
      };
      this.#slotWaiters.push(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  #drain() {
    while (this.#slotWaiters.length > 0 && this.#preloading + this.#deepRunning < MAX_PARALLEL) {
      this.#slotWaiters.shift()?.();
    }
  }

  #retryAfter(delayMs: number) {
    const at = Date.now() + delayMs;
    if (this.#retryTimer && this.#retryAt <= at) {
      return;
    }
    clearTimeout(this.#retryTimer);
    this.#retryAt = at;
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      this.#retryHovered();
      this.#pump();
    }, delayMs);
  }

  // same-person pointer moves never call show() again, so a failed message would stay until the pointer leaves
  #retryHovered() {
    const hovered = this.hovered;
    const status = hovered?.view.status;
    if (!hovered || (status !== 'busy' && status !== 'unreachable' && status !== 'unauthorized')) {
      return;
    }
    const blockedUntil = status === 'busy' ? (this.#parkedUntil.get(hovered.personId) ?? 0) : this.#backoffUntil;
    const blockedFor = blockedUntil - Date.now();
    if (blockedFor > 0) {
      this.#retryAfter(blockedFor + 100);
      return;
    }
    this.#start(hovered.personId, hovered.x, hovered.y);
  }

  #nextFaceToPreload() {
    let best: string | undefined;
    let bestTop = Infinity;
    for (const [personId, { element, top }] of this.#visibleFaces) {
      if (!element.isConnected) {
        this.#visibleFaces.delete(personId);
        continue;
      }
      if (this.#preloaded.has(personId) || this.#cachedPhoto(personId)) {
        continue;
      }
      const parkedFor = (this.#parkedUntil.get(personId) ?? 0) - Date.now();
      if (parkedFor > 0) {
        this.#retryAfter(parkedFor + 100);
        continue;
      }
      if (top >= bestTop) {
        continue;
      }
      bestTop = top;
      best = personId;
    }
    return best;
  }

  #pump() {
    if (!this.enabled || !this.supported) {
      return;
    }

    const backoffFor = this.#backoffUntil - Date.now();
    if (backoffFor > 0) {
      this.#retryAfter(backoffFor);
      return;
    }

    while (
      this.#preloading < PRELOAD_PARALLEL &&
      this.#preloading + this.#deepRunning < MAX_PARALLEL &&
      this.#slotWaiters.length === 0
    ) {
      const personId = this.#nextFaceToPreload();
      if (!personId) {
        return;
      }
      this.#preloaded.add(personId);
      this.#preloading++;
      // a rejection means it joined a hover lookup that was aborted; allow a later preload
      void this.#lookup(personId, false)
        .then((result) => this.#recordFailure(personId, result))
        .catch(() => this.#preloaded.delete(personId))
        .finally(() => {
          this.#preloading--;
          this.#drain();
          this.#pump();
        });
    }
  }

  // the photo in memory, else a persisted one that is still current (same person version, under a day old)
  #cachedPhoto(personId: string) {
    const photo = this.#photos.get(personId);
    if (photo && (this.#boxlessUntil.get(photo) ?? Infinity) > Date.now()) {
      return photo;
    }
    if (photo) {
      this.#photos.delete(personId);
      this.#preloaded.delete(personId);
    }
    // without a version there is nothing to tell a current entry from an outdated one
    const updatedAt = this.#updatedAt.get(personId);
    const entry = updatedAt === undefined ? undefined : this.#store().get(personId);
    if (!entry) {
      return;
    }
    const age = Date.now() - entry.savedAt;
    if (entry.updatedAt !== updatedAt || age < 0 || age >= LOOKUPS_TTL_MS) {
      this.#forget(personId);
      return;
    }
    this.#photos.set(personId, entry.photo);
    this.#restored.add(entry.photo);
    return entry.photo;
  }

  #storage() {
    return this.#injectedStorage ?? defaultStorage();
  }

  #read(key: string) {
    try {
      return this.#storage()?.getItem(key);
    } catch {
      // unavailable storage: nothing was kept
    }
  }

  // read once; unreadable or corrupt data means starting empty
  #store() {
    const stored = this.#stored;
    // a manager created after the sign-in event (client-side navigation) has not learned the user yet
    if (this.#userId === undefined && authManager.authenticated) {
      this.#setUser(authManager.user.id);
    }
    if (this.#storedLoaded) {
      return stored;
    }
    this.#storedLoaded = true;
    for (const [personId, entry] of parseStored(this.#read(LOOKUPS_KEY))) {
      stored.set(personId, entry);
    }
    this.#evictOldest();
    return stored;
  }

  #persist(personId: string, photo: PersonPhoto, updatedAt?: string) {
    // a photo without a face box would be cached for a day, although the box may only be missing for now
    if (updatedAt === undefined || photo.box === null) {
      return;
    }
    this.#store().set(personId, { photo, updatedAt, savedAt: Date.now() });
    this.#dirty.add(personId);
    this.#evictOldest();
    this.#scheduleSave();
  }

  #forget(personId: string) {
    if (this.#store().delete(personId)) {
      this.#dirty.add(personId);
      this.#scheduleSave();
    }
  }

  #clearLookups() {
    this.#updatedAt.clear();
    this.#userId = undefined;
    this.#dropLookups();
  }

  // another account than the stored lookups belong to (also after a logout that emitted no event, e.g. OAuth)
  #setUser(userId: string) {
    if (this.#userId === userId) {
      return;
    }
    this.#userId = userId;
    if (this.#read(LOOKUPS_USER_KEY) !== userId) {
      this.#dropLookups();
      try {
        this.#storage()?.setItem(LOOKUPS_USER_KEY, userId);
      } catch {
        // unavailable storage
      }
    }
  }

  #dropLookups() {
    this.#photos.clear();
    this.#settled.clear();
    this.#preloaded.clear();
    this.#stored.clear();
    this.#dirty.clear();
    this.#storedLoaded = true;
    clearTimeout(this.#saveTimer);
    this.#saveTimer = undefined;
    try {
      this.#storage()?.removeItem(LOOKUPS_KEY);
      if (!this.#userId) {
        this.#storage()?.removeItem(LOOKUPS_USER_KEY);
      }
    } catch {
      // unavailable storage: nothing was kept
    }
  }

  #evictOldest() {
    const stored = this.#stored;
    if (stored.size <= LOOKUPS_MAX) {
      return;
    }
    const oldest = [...stored].sort(([, a], [, b]) => a.savedAt - b.savedAt).slice(0, stored.size - LOOKUPS_MAX);
    for (const [personId] of oldest) {
      stored.delete(personId);
    }
  }

  // writes are batched, so a burst of lookups costs one write
  #scheduleSave() {
    if (this.#saveTimer) {
      return;
    }
    this.#saveTimer = setTimeout(() => this.#save(), LOOKUPS_SAVE_DELAY_MS);
  }

  #save() {
    if (!this.#saveTimer) {
      return;
    }
    clearTimeout(this.#saveTimer);
    this.#saveTimer = undefined;
    try {
      if (this.#userId !== undefined && this.#read(LOOKUPS_USER_KEY) !== this.#userId) {
        // another tab logged out or signed in as someone else: this snapshot is not theirs to write
        this.#stored.clear();
        this.#dirty.clear();
        return;
      }
      // merge with what other tabs stored meanwhile; only entries changed here win
      for (const [personId, entry] of parseStored(this.#read(LOOKUPS_KEY))) {
        const own = this.#stored.get(personId);
        if (!this.#dirty.has(personId) && (!own || own.savedAt < entry.savedAt)) {
          this.#stored.set(personId, entry);
        }
      }
      this.#dirty.clear();
      this.#evictOldest();
      this.#storage()?.setItem(LOOKUPS_KEY, JSON.stringify(Object.fromEntries(this.#stored)));
    } catch {
      // quota or unavailable storage: lookups are simply not kept
    }
  }

  #recordFailure(personId: string, result: PersonPhotoResult) {
    if (result.photo || !isTransientFailure(result.failure)) {
      return;
    }
    this.#preloaded.delete(personId);
    const now = Date.now();
    const blockedUntil = result.failure === 'busy' ? (this.#parkedUntil.get(personId) ?? 0) : this.#backoffUntil;
    if (now < blockedUntil) {
      // keep the block as is, but retry a hovered face when it ends (a park outlasts the 30 s timer)
      if (this.hovered?.personId === personId) {
        this.#retryAfter(blockedUntil - now + 100);
      }
      return;
    }
    if (result.failure === 'busy') {
      this.#parkedUntil.set(personId, now + SLOW_PERSON_PARK_MS);
    } else {
      this.#backoffUntil = now + SERVER_BACKOFF_MS;
    }
    this.#retryAfter(SERVER_BACKOFF_MS);
  }
}

export const createFacePreviewManager = (storage?: FacePreviewStorage) => new FacePreviewManager(storage);

export const facePreviewManager = createFacePreviewManager();
