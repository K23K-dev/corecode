'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Button, EmptyState, Loader } from '@mantine/core';
import { CircleAlert } from 'lucide-react';
import { requestJson } from '../lib/api';
import { ProgressStore } from '../lib/progress-store';
import type { Catalog } from '../shared';
import TopBar from './TopBar';

type AppData = { catalog: Catalog; store: ProgressStore };
const AppContext = createContext<AppData | null>(null);

export const useAppData = () => useContext(AppContext)!;

export default function AppProvider({ children }: { children: ReactNode }) {
  const [loaded, setLoaded] = useState<AppData | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    void (async () => {
      try {
        const [catalog, store] = await Promise.all([
          requestJson<Catalog>('/api/catalog', {
            failure: 'The problem catalog is unavailable. Please retry in a moment.',
          }),
          ProgressStore.open(),
        ]);
        if (active) setLoaded({ catalog, store });
      } catch (reason) {
        if (active)
          setError(reason instanceof Error ? reason.message : 'The database is unavailable.');
      }
    })();
    return () => {
      active = false;
    };
  }, [attempt]);
  if (loaded) return <AppContext.Provider value={loaded}>{children}</AppContext.Provider>;
  return (
    <>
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
