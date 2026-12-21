import { PersistedLocalStorage } from '#lib/utils/persisted.ts';
import {
  findPersonPhoto,
  isTransientFailure,
  type PersonPhoto,
  type PersonPhotoFailure,
  type PersonPhotoResult,
} from '#lib/utils/person-photo.ts';
import { browser } from '$app/env';

const PRELOAD_PARALLEL = 2;
const SERVER_BACKOFF_MS = 30_000;
const SLOW_PERSON_PARK_MS = 300_000;
const TYPING_QUIET_MS = 2000;
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock']);
const NON_TEXT_INPUT_TYPES = new Set(['checkbox', 'radio', 'button', 'submit']);

export type FacePreviewStatus = 'loading' | 'photo_failed' | PersonPhotoFailure;

export type FacePreviewView = { photo: PersonPhoto; status?: never } | { photo?: never; status: FacePreviewStatus };

export type HoveredFace = { personId: string; x: number; y: number; view: FacePreviewView };

const isEditable = (element: EventTarget | null) =>
  element instanceof HTMLElement &&
  (element.isContentEditable ||
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(element.type)));

class FacePreviewManager {
  #enabled = new PersistedLocalStorage<boolean>('face-preview-enabled', false);
  #photos = new Map<string, PersonPhoto>();
  #lookups = new Map<string, { deep: boolean; result: Promise<PersonPhotoResult> }>();
  #visibleFaces = new Map<string, { element: HTMLElement; top: number }>();
  #observedPeople = new Map<Element, string>();
  #preloaded = new Set<string>();
  #parkedUntil = new Map<string, number>();
  #backoffUntil = 0;
  #running = 0;
  #hoverToken = 0;
  #lastKeyAt = 0;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #retryAt = 0;
  #observer: IntersectionObserver | undefined;

  hovered = $state.raw<HoveredFace>();

  get enabled() {
    return this.#enabled.current;
  }

  set enabled(value: boolean) {
    this.#enabled.current = value;
    if (value) {
      this.#preloaded.clear();
      this.#pump();
    } else {
      this.hide();
    }
  }

  show(personId: string, x: number, y: number) {
    if (!this.enabled || this.#isTyping() || !document.hasFocus()) {
      return;
    }

    const token = ++this.#hoverToken;
    const photo = this.#photos.get(personId);
    this.hovered = { personId, x, y, view: photo ? { photo } : { status: 'loading' } };
    if (photo) {
      return;
    }

    void this.#lookup(personId, true).then((result) => {
      this.#recordFailure(personId, result);
      if (token !== this.#hoverToken || !this.hovered) {
        return;
      }
      this.hovered = {
        ...this.hovered,
        view: result.photo ? { photo: result.photo } : { status: result.failure },
      };
    });
  }

  move(x: number, y: number) {
    if (this.hovered) {
      this.hovered = { ...this.hovered, x, y };
    }
  }

  hide() {
    this.#hoverToken++;
    this.hovered = undefined;
  }

  hideFor(personId: string) {
    if (this.hovered?.personId === personId) {
      this.hide();
    }
  }

  reportPhotoFailed(personId: string, photo: PersonPhoto) {
    if (this.#photos.get(personId) === photo) {
      this.#photos.delete(personId);
      this.#preloaded.delete(personId);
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
      if (this.hovered) {
        this.hide();
      }
      return;
    }
    if (this.hovered?.personId === personId) {
      this.move(event.clientX, event.clientY);
    } else {
      this.show(personId, event.clientX, event.clientY);
    }
  }

  handlePointerOut(event: PointerEvent) {
    if (!event.relatedTarget && this.hovered) {
      this.hide();
    }
  }

  observe(element: HTMLElement, personId: string) {
    this.#observedPeople.set(element, personId);
    this.#getObserver()?.observe(element);
  }

  unobserve(element: HTMLElement) {
    const personId = this.#observedPeople.get(element);
    this.#observedPeople.delete(element);
    this.#observer?.unobserve(element);
    if (personId && this.#visibleFaces.get(personId)?.element === element) {
      this.#visibleFaces.delete(personId);
    }
  }

  #isTyping() {
    return isEditable(document.activeElement) || Date.now() - this.#lastKeyAt < TYPING_QUIET_MS;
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
      { rootMargin: '0px 0px 100% 0px' },
    );
    return this.#observer;
  }

  #lookup(personId: string, deep: boolean): Promise<PersonPhotoResult> {
    const photo = this.#photos.get(personId);
    if (photo) {
      return Promise.resolve({ photo });
    }

    const inFlight = this.#lookups.get(personId);
    if (inFlight && (inFlight.deep || !deep)) {
      return inFlight.result;
    }
    if (inFlight) {
      return inFlight.result.then((result) => (result.photo ? result : this.#lookup(personId, true)));
    }
    if (deep && Date.now() < this.#backoffUntil) {
      return Promise.resolve({ photo: null, failure: 'unreachable' });
    }
    if (deep && Date.now() < (this.#parkedUntil.get(personId) ?? 0)) {
      return Promise.resolve({ photo: null, failure: 'busy' });
    }

    const result: Promise<PersonPhotoResult> = findPersonPhoto(personId, { deep })
      .then((found) => {
        if (found.photo) {
          this.#photos.set(personId, found.photo);
        }
        return found;
      })
      .finally(() => {
        if (this.#lookups.get(personId)?.result === result) {
          this.#lookups.delete(personId);
        }
      });
    this.#lookups.set(personId, { deep, result });
    return result;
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
      this.#pump();
    }, delayMs);
  }

  #nextFaceToPreload() {
    let best: string | undefined;
    let bestTop = Infinity;
    for (const [personId, { element, top }] of this.#visibleFaces) {
      if (!element.isConnected) {
        this.#visibleFaces.delete(personId);
        continue;
      }
      if (this.#preloaded.has(personId) || this.#photos.has(personId)) {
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
    if (!this.enabled) {
      return;
    }

    const backoffFor = this.#backoffUntil - Date.now();
    if (backoffFor > 0) {
      this.#retryAfter(backoffFor);
      return;
    }

    while (this.#running < PRELOAD_PARALLEL) {
      const personId = this.#nextFaceToPreload();
      if (!personId) {
        return;
      }
      this.#preloaded.add(personId);
      this.#running++;
      void this.#lookup(personId, false)
        .then((result) => this.#recordFailure(personId, result))
        .finally(() => {
          this.#running--;
          this.#pump();
        });
    }
  }

  #recordFailure(personId: string, result: PersonPhotoResult) {
    if (result.photo || !isTransientFailure(result.failure)) {
      return;
    }
    this.#preloaded.delete(personId);
    if (result.failure === 'busy') {
      this.#parkedUntil.set(personId, Date.now() + SLOW_PERSON_PARK_MS);
    } else {
      this.#backoffUntil = Date.now() + SERVER_BACKOFF_MS;
    }
    this.#retryAfter(SERVER_BACKOFF_MS);
  }
}

export const facePreviewManager = new FacePreviewManager();
