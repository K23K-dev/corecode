import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Anchor, Group } from '@mantine/core';
import { APP_NAME } from '../lib/theme';

export default function TopBar({ children }: { children?: ReactNode }) {
  return (
    <Group component="header" h={56} px="md" bg="dark.9" justify="space-between" wrap="nowrap">
      <Anchor
        component={Link}
        href="/"
        c="bright"
        fw={650}
        fz={19}
        style={{ letterSpacing: '-0.045em' }}
        underline="never"
        aria-label={`${APP_NAME} library`}
      >
        <Group gap={8} wrap="nowrap">
          <Image src="/hone.svg" width={25} height={25} alt="" loading="eager" />
          {APP_NAME}
        </Group>
      </Anchor>
      {children}
    </Group>
  );
}
