'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button, EmptyState, Loader } from '@mantine/core';
import { CircleAlert } from 'lucide-react';
import { requestJson } from '../lib/api';
import { APP_NAME } from '../lib/theme';
import type { Catalog, ProgressData } from '../shared';
import TopBar from './TopBar';

type AppData = { catalog: Catalog; progress: ProgressData };
const AppContext = createContext<(AppData & { refreshProgress: () => Promise<void> }) | null>(null);
const readProgress = () =>
  requestJson<ProgressData>('/api/progress', { failure: 'Your progress could not be loaded.' });

export const useAppData = () => useContext(AppContext)!;

export default function AppProvider({ children }: { children: ReactNode }) {
  const [loaded, setLoaded] = useState<AppData | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const latestRefresh = useRef(0);
  const refreshProgress = useCallback(async () => {
    const request = ++latestRefresh.current;
    try {
      const progress = await readProgress();
      if (request === latestRefresh.current) setLoaded((data) => data && { ...data, progress });
    } catch {}
  }, []);
  useEffect(() => {
    let active = true;
    setError('');
    void (async () => {
      try {
        const [catalog, progress] = await Promise.all([
          requestJson<Catalog>('/api/catalog', {
            failure: 'The problem catalog is unavailable. Please retry in a moment.',
          }),
          readProgress(),
        ]);
        if (active) setLoaded({ catalog, progress });
      } catch (reason) {
        if (active)
          setError(reason instanceof Error ? reason.message : 'The database is unavailable.');
      }
    })();
    return () => {
      active = false;
    };
  }, [attempt]);
  if (loaded)
    return (
      <AppContext.Provider value={{ ...loaded, refreshProgress }}>{children}</AppContext.Provider>
    );
  return (
    <>
      <title>{APP_NAME}</title>
      <TopBar />
      <main>
        <EmptyState
          mt={120}
          role={error ? 'alert' : 'status'}
          icon={error ? <CircleAlert size={25} /> : <Loader size="sm" />}
          title={error ? 'Practice could not be loaded' : 'Loading your practice…'}
          description={error || undefined}
        >
          {error && <Button onClick={() => setAttempt((value) => value + 1)}>Retry</Button>}
        </EmptyState>
      </main>
    </>
  );
}
