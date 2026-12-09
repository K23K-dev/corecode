import type { ProgressData } from '../shared';
import { requestJson } from './api';

type ProgressView = { progress: ProgressData; drafts: Record<string, string>; stars: string[] };

const readProgress = () =>
  requestJson<ProgressData>('/api/progress', { failure: 'Your progress could not be loaded.' });

export class ProgressStore {
  private view: ProgressView;
  private listeners = new Set<() => void>();

  private constructor(progress: ProgressData) {
    const drafts: Record<string, string> = {};
    for (const key of Object.keys(localStorage))
      if (key.startsWith('draft:')) drafts[key.slice(6)] = localStorage.getItem(key) ?? '';
    const stars: string[] = JSON.parse(localStorage.getItem('stars') ?? '[]');
    this.view = { progress, drafts, stars };
  }
  static async open() {
    return new ProgressStore(await readProgress());
  }
  getSnapshot = () => this.view;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private publish(changes: Partial<ProgressView>) {
    this.view = { ...this.view, ...changes };
    this.listeners.forEach((listener) => listener());
  }

  setDraft(id: string, code: string) {
    localStorage.setItem(`draft:${id}`, code);
    this.publish({ drafts: { ...this.view.drafts, [id]: code } });
  }
  setStar(id: string, starred: boolean) {
    const stars = this.view.stars.filter((star) => star !== id).concat(starred ? [id] : []);
    localStorage.setItem('stars', JSON.stringify(stars));
    this.publish({ stars });
  }
  async refresh() {
    try {
      this.publish({ progress: await readProgress() });
    } catch {}
  }
}
