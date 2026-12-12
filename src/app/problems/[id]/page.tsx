'use client';

import { use, useCallback, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  Alert,
  Box,
  Button,
  EmptyState,
  Group,
  Modal,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  FileQuestion,
  List,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import type { Problem } from '../../../shared';
import { useAppData } from '../../../components/AppProvider';
import type { ProblemTab } from '../../../components/ProblemPanel';
import Results from '../../../components/Results';
import TopBar from '../../../components/TopBar';
import { useRunner } from '../../../lib/useRunner';
import { APP_NAME } from '../../../lib/theme';

const CodeEditor = dynamic(() => import('../../../components/CodeEditor'), { ssr: false });
const ProblemPanel = dynamic(() => import('../../../components/ProblemPanel'));
const BORDER = '1px solid var(--mantine-color-dark-4)';

export default function ProblemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = use(params);
  const initialTab = use(searchParams).tab === 'solution' ? 'solution' : 'question';
  const { catalog } = useAppData();
  const problem = catalog.problems.find((item) => item.id === id);
  if (!problem)
    return (
      <main>
        <title>{`Problem not found · ${APP_NAME}`}</title>
        <EmptyState mt={120} icon={<FileQuestion size={25} />}>
          <EmptyState.Title order={1}>Problem not found</EmptyState.Title>
          <EmptyState.Actions>
            <Button component={Link} href="/">
              Back to practice
            </Button>
          </EmptyState.Actions>
        </EmptyState>
      </main>
    );
  return <ProblemView key={problem.id} problem={problem} initialTab={initialTab} />;
}

function ProblemView({ problem, initialTab }: { problem: Problem; initialTab: ProblemTab }) {
  const { progress, refreshProgress } = useAppData();
  const draftKey = `draft:${problem.id}`;
  const [draft, setDraft] = useState(() => localStorage.getItem(draftKey));
  const saved = progress[problem.id];
  const [showReset, setShowReset] = useState(false);
  const [mobilePane, setMobilePane] = useState('problem');
  const attempts = saved?.attempts ?? [];
  const code = draft ?? attempts.at(-1)?.code ?? problem.starterCode;
  const {
    execution,
    running,
    stopping,
    notice,
    setNotice,
    consoleOpen,
    setConsoleOpen,
    execute,
    cancel,
    clearResult,
  } = useRunner(refreshProgress, problem, code, () => setMobilePane('code'));

  const updateDraft = useCallback(
    (next: string) => {
      localStorage.setItem(draftKey, next);
      setDraft(next);
    },
    [draftKey],
  );
  const showCodeLimit = useCallback(() => {
    setNotice('That edit was not applied: code is limited to 32,768 characters.');
  }, [setNotice]);

  function resetDraft() {
    updateDraft(problem.starterCode);
    setShowReset(false);
    clearResult();
  }
  const pane = (name: string) => ({ base: mobilePane === name ? 'flex' : 'none', sm: 'flex' });

  return (
    <Stack h="100dvh" gap={0}>
      <title>{`${problem.title} · ${APP_NAME}`}</title>
      <TopBar>
        <Button
          component={Link}
          href="/"
          variant="subtle"
          color="gray"
          leftSection={<List size={17} />}
          aria-label="Back to practice"
        >
          {problem.deck}
        </Button>
      </TopBar>
      <SegmentedControl
        hiddenFrom="sm"
        color="lavender"
        fullWidth
        radius={0}
        value={mobilePane}
        onChange={setMobilePane}
        data={[
          { value: 'problem', label: 'Problem' },
          { value: 'code', label: 'Code & results' },
        ]}
      />
      <Box component="main" flex={1} mih={0} display="flex">
        <Box flex={1} miw={0} display={pane('problem')} style={{ borderRight: BORDER }}>
          <ProblemPanel
            problem={problem}
            solved={Boolean(saved?.solved)}
            attempts={attempts}
            initialTab={initialTab}
          />
        </Box>
        <Box
          component="section"
          aria-label="Coding workspace"
          flex={1}
          miw={0}
          display={pane('code')}
          style={{ flexDirection: 'column' }}
        >
          <Group justify="space-between" px="md" py={6}>
            <Text fw={600}>{problem.language}</Text>
            <Button
              variant="subtle"
              color="gray"
              size="compact-sm"
              leftSection={<RotateCcw size={15} />}
              disabled={running}
              onClick={() => setShowReset(true)}
              title="Reset code"
            >
              Reset
            </Button>
          </Group>
          <Box flex={1} mih={80}>
            <CodeEditor
              code={code}
              language={problem.language}
              onChange={updateDraft}
              onLimit={showCodeLimit}
              readOnly={running && !execution?.jobState}
            />
          </Box>
          {notice && (
            <Alert
              color="yellow"
              radius={0}
              withCloseButton
              closeButtonLabel="Dismiss message"
              onClose={() => setNotice('')}
            >
              {notice}
            </Alert>
          )}
          {consoleOpen && (
            <Paper
              component="section"
              aria-labelledby="console-results-title"
              radius={0}
              p="md"
              mah="45%"
              style={{ overflow: 'auto', borderTop: BORDER }}
            >
              <Title id="console-results-title" order={2} size="h6" mb="sm">
                Results
              </Title>
              <Results
                execution={execution}
                running={running}
                stale={execution?.code !== undefined && execution.code !== code}
              />
            </Paper>
          )}
          <Group
            justify="space-between"
            px={{ base: 'xs', xs: 'md' }}
            gap="xs"
            py="xs"
            style={{ borderTop: BORDER }}
          >
            <Button
              variant="subtle"
              color="gray"
              px={{ base: 4, xs: 'md' }}
              rightSection={consoleOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
              aria-label="Console"
              aria-expanded={consoleOpen}
              onClick={() => setConsoleOpen((value) => !value)}
            >
              Console
            </Button>
            <Group gap={8}>
              {running || stopping ? (
                <Button
                  color="red"
                  leftSection={<Square size={14} />}
                  onClick={() => void cancel()}
                  disabled={stopping || execution?.jobState === 'canceling'}
                >
                  {stopping || execution?.jobState === 'canceling' ? 'Stopping…' : 'Stop'}
                </Button>
              ) : (
                <>
                  <Button
                    variant="default"
                    leftSection={<Play size={14} />}
                    onClick={() => void execute('example')}
                    aria-label="Run example"
                  >
                    Run
                  </Button>
                  <Button
                    leftSection={<ArrowUp size={16} />}
                    onClick={() => void execute('submit')}
                  >
                    Submit
                  </Button>
                </>
              )}
            </Group>
          </Group>
        </Box>
      </Box>
      <Modal opened={showReset} onClose={() => setShowReset(false)} title="Reset this solution?">
        <Text fz="sm">
          This replaces your current draft with the starter code. Your past submissions and solved
          status will stay.
        </Text>
        <Group justify="flex-end" mt="lg">
          <Button variant="default" onClick={() => setShowReset(false)}>
            Keep editing
          </Button>
          <Button onClick={resetDraft}>Reset code</Button>
        </Group>
      </Modal>
    </Stack>
  );
}
