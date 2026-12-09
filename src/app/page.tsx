'use client';

import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useLocalStorage } from '@mantine/hooks';
import { useRouter } from 'next/navigation';
import { Accordion, Container, Flex, Group, Progress, Stack, Text, Title } from '@mantine/core';
import type { Problem } from '../shared';
import { useAppData } from '../components/AppProvider';
import ProblemTable from '../components/ProblemTable';
import ProgressSidebar from '../components/ProgressSidebar';
import TopBar from '../components/TopBar';

const MemoizedProgressSidebar = memo(ProgressSidebar);

let openDecks = new Set<string>();

export default function ProblemListPage() {
  const { catalog, progress, refreshProgress } = useAppData();
  const [stars, setStars] = useLocalStorage<string[]>({
    key: 'stars',
    defaultValue: [],
    getInitialValueInEffect: false,
  });
  const router = useRouter();
  const [expanded, setExpanded] = useState(openDecks);
  useEffect(() => {
    openDecks = expanded;
  }, [expanded]);
  useEffect(() => {
    document.title = 'Code Practice';
    void refreshProgress();
  }, [refreshProgress]);
  const onSelect = useCallback(
    (problem: Problem, tab: 'question' | 'solution' = 'question') => {
      router.push(
        `/problems/${encodeURIComponent(problem.id)}${tab === 'solution' ? '?tab=solution' : ''}`,
      );
    },
    [router],
  );
  const onStar = useCallback(
    (id: string, starred: boolean) => {
      setStars((current) => current.filter((star) => star !== id).concat(starred ? [id] : []));
    },
    [setStars],
  );
  const groups = useMemo(
    () =>
      catalog.decks.map((deck) => {
        const items = catalog.problems.filter((problem) => problem.deckId === deck.id);
        const solved = items.filter((problem) => progress[problem.id]?.solved).length;
        return { ...deck, items, solved };
      }),
    [catalog, progress],
  );

  return (
    <>
      <TopBar />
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
                        aria-label={`${group.solved} of ${group.items.length} solved`}
                      >
                        {group.solved}/{group.items.length}
                      </Text>
                      <Progress
                        w={100}
                        size="sm"
                        value={(group.solved / group.items.length) * 100}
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
          </Stack>
          <MemoizedProgressSidebar problems={catalog.problems} progress={progress} />
        </Flex>
      </Container>
    </>
  );
}
