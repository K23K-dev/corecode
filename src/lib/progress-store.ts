import {
  applyProgressChanges,
  type ProgressChanges,
  type ProgressData,
  type ProgressState,
} from '../shared';
import { requestJson } from './api';

type ProgressView = { progress: ProgressData; stars: string[]; warning: string };

const SAVE_DELAY = 250;
const RETRY_DELAYS = [1000, 3000, 10000];
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'The database request failed.';

export class ProgressStore {
  private saved!: ProgressState;
  private pending: ProgressChanges = { drafts: {}, stars: {} };
  private view!: ProgressView;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> | null = null;
  private failures = 0;
  private disposed = false;
  private pageEvents = new AbortController();

  private constructor() {}
  static async open(): Promise<ProgressStore> {
    const store = new ProgressStore();
    store.saved = await store.readState();
    store.publish();
    const { signal } = store.pageEvents;
    const save = () => void store.flush();
    const refresh = () => void store.refresh();
    window.addEventListener('pagehide', save, { signal });
    window.addEventListener('focus', refresh, { signal });
    window.addEventListener('online', refresh, { signal });
    document.addEventListener(
      'visibilitychange',
      () => (document.visibilityState === 'hidden' ? save() : refresh()),
      { signal },
    );
    return store;
  }
  getSnapshot = (): ProgressView => this.view;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private get dirty() {
    return Object.values(this.pending).some((changes) => Object.keys(changes).length > 0);
  }
  private publish(warning = '') {
    this.view = { ...applyProgressChanges(this.saved, this.pending), warning };
    this.listeners.forEach((listener) => listener());
  }
  private readState() {
    return requestJson<ProgressState>('/api/state', {
      failure: 'Your progress could not be loaded.',
    });
  }

  setDraft(id: string, code: string) {
    const previous = this.view.progress[id];
    if (previous?.draft === code) return;
    const at = new Date(
      Math.max(Date.now(), Date.parse(previous?.updatedAt ?? '') + 1 || 0),
    ).toISOString();
    this.pending.drafts[id] = { at, value: code };
    this.changed();
  }
  setStar(id: string, starred: boolean) {
    this.pending.stars[id] = starred;
    this.changed();
  }
  private changed() {
    this.failures = 0;
    this.publish();
    this.schedule(SAVE_DELAY);
  }
  private schedule(delay: number) {
    clearTimeout(this.timer);
    if (!this.disposed) this.timer = setTimeout(() => void this.flush(), delay);
  }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.saving) return this.saving;
    if (!this.dirty || this.disposed) return Promise.resolve();
    this.saving = this.save().finally(() => {
      this.saving = null;
    });
    return this.saving;
  }
  private async save() {
    const sent: ProgressChanges = {
      drafts: { ...this.pending.drafts },
      stars: { ...this.pending.stars },
    };
    try {
      const latest = await requestJson<ProgressState>('/api/state', {
        method: 'PUT',
        body: sent,
        failure: 'Changes are not saved yet. Keep this tab open while it retries.',
      });
      if (latest.revision >= this.saved.revision) this.saved = latest;
      for (const kind of ['drafts', 'stars'] as const)
        for (const [id, change] of Object.entries(sent[kind]))
          if (this.pending[kind][id] === change) delete this.pending[kind][id];
      this.failures = 0;
      this.publish();
      if (this.dirty) this.schedule(SAVE_DELAY);
    } catch (error) {
      this.publish(message(error));
      if (this.failures < RETRY_DELAYS.length) this.schedule(RETRY_DELAYS[this.failures++]);
    }
  }

  async refresh(): Promise<void> {
    if (this.disposed) return;
    try {
      const latest = await this.readState();
      if (this.disposed) return;
      if (latest.revision >= this.saved.revision) this.saved = latest;
      this.publish();
      if (this.dirty) this.schedule(SAVE_DELAY);
    } catch (error) {
      if (!this.disposed) this.publish(message(error));
    }
  }
  retry = (): Promise<void> => {
    this.failures = 0;
    return this.dirty ? this.flush() : this.refresh();
  };
  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    this.listeners.clear();
    this.pageEvents.abort();
  }
}
