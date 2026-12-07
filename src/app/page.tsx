'use client';

import { memo, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import {
  Accordion,
  Button,
  Container,
  EmptyState,
  Flex,
  Group,
  Progress,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { Search } from 'lucide-react';
import type { Problem } from '../shared/catalog';
import { ProgressWarning, useAppData } from '../components/AppProvider';
import ProblemTable from '../components/ProblemTable';
import ProgressSidebar from '../components/ProgressSidebar';
import TopBar from '../components/TopBar';

const MemoizedProgressSidebar = memo(ProgressSidebar);

// Kept outside the page while the app is open, so the search and open decks survive visits to
// problems.
let remembered = { query: '', expanded: new Set<string>() };

// "/": every problem by deck, with search and the progress sidebar.
export default function ProblemListPage() {
  const { catalog, store } = useAppData();
  const { progress, stars } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const router = useRouter();
  const [query, setQuery] = useState(remembered.query);
  const [expanded, setExpanded] = useState(remembered.expanded);
  useEffect(() => {
    remembered = { query, expanded };
  }, [query, expanded]);
  useEffect(() => {
    document.title = 'Code Practice';
    void store.refresh();
  }, [store]);
  const onSelect = useCallback(
    (problem: Problem, tab: 'question' | 'solution' = 'question') => {
      router.push(
        `/problems/${encodeURIComponent(problem.id)}${tab === 'solution' ? '?tab=solution' : ''}`,
      );
    },
    [router],
  );
  const onStar = useCallback((id: string, value: boolean) => store.setStar(id, value), [store]);

  // Each deck with its matching problems and solved count.
  const search = query.trim().toLowerCase();
  const groups = useMemo(
    () =>
      catalog.decks
        .map((deck) => {
          const all = catalog.problems.filter((problem) => problem.deckId === deck.id);
          return {
            ...deck,
            items: all.filter((problem) =>
              `${problem.title} ${problem.deck} ${problem.topic ?? ''} ${problem.prompt}`
                .toLowerCase()
                .includes(search),
            ),
            total: all.length,
            solved: all.filter((problem) => progress[problem.id]?.solved).length,
          };
        })
        // Decks without problems stay hidden; while searching, so do decks without matches.
        .filter((group) => group.total > 0 && (group.items.length > 0 || !search)),
    [catalog, progress, search],
  );
  function changeQuery(value: string) {
    setQuery(value);
    // Searching opens every deck so the matches are visible.
    if (value.trim()) setExpanded(new Set(catalog.decks.map((deck) => deck.id)));
  }
  function clearSearch() {
    setQuery('');
    setExpanded(new Set());
  }

  return (
    <>
      <TopBar />
      <ProgressWarning store={store} />
      <Container size={1200} py="xl">
        <Flex
          component="main"
          aria-label="Practice library"
          gap="xl"
          align="flex-start"
          direction={{ base: 'column', lg: 'row' }}
        >
          <Stack flex={1} w="100%" miw={0}>
            <div>
              <Title order={1}>
                Code Practice
                <Text span c="teal" inherit>
                  .
                </Text>
              </Title>
              <Text c="dimmed">
                Build your skills, one problem at a time. Practice by topic and track your progress.
              </Text>
            </div>
            <TextInput
              type="search"
              aria-label="Search problems"
              placeholder="Search problems"
              leftSection={<Search size={15} />}
              value={query}
              onChange={(event) => changeQuery(event.currentTarget.value)}
            />
            {groups.length === 0 ? (
              <EmptyState icon={<Search size={25} />}>
                <EmptyState.Title order={2}>No matching problems</EmptyState.Title>
                <EmptyState.Description>Try another search.</EmptyState.Description>
                <EmptyState.Actions>
                  <Button onClick={clearSearch}>Clear search</Button>
                </EmptyState.Actions>
              </EmptyState>
            ) : (
              <Accordion
                multiple
                variant="separated"
                value={[...expanded]}
                onChange={(value) => setExpanded(new Set(value))}
              >
                {groups.map((group) => (
                  <Accordion.Item key={group.id} value={group.id}>
                    <Accordion.Control>
                      <Group wrap="nowrap">
                        <Text fw={600} flex={1}>
                          {group.name}
                        </Text>
                        <Text
                          fz="sm"
                          c="dimmed"
                          aria-label={`${group.solved} of ${group.total} solved`}
                        >
                          {group.solved}/{group.total}
                        </Text>
                        <Progress
                          w={100}
                          size="sm"
                          value={(group.solved / group.total) * 100}
                          aria-hidden
                        />
                      </Group>
                    </Accordion.Control>
                    <Accordion.Panel>
                      <ProblemTable
                        items={group.items}
                        label={`${group.name} problems`}
                        progress={progress}
                        starred={stars}
                        onSelect={onSelect}
                        onStar={onStar}
                      />
                    </Accordion.Panel>
                  </Accordion.Item>
                ))}
              </Accordion>
            )}
          </Stack>
          <MemoizedProgressSidebar problems={catalog.problems} progress={progress} />
        </Flex>
      </Container>
    </>
  );
}
