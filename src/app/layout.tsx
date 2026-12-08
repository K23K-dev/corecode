import type { Metadata, Viewport } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import { ColorSchemeScript, MantineProvider, mantineHtmlProps } from '@mantine/core';
import AppProvider from '../components/AppProvider';
import { theme } from '../lib/theme';
import '@mantine/core/styles.css';

export const metadata: Metadata = {
  title: 'Code Practice',
  description: 'A personal coding workbench for short, focused practice.',
};

export const viewport: Viewport = { themeColor: '#1f1f1f' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      {...mantineHtmlProps}
      style={{ '--mantine-color-body': 'var(--mantine-color-dark-8)' } as CSSProperties}
    >
      <head>
        <ColorSchemeScript forceColorScheme="dark" />
      </head>
      <body>
        <MantineProvider theme={theme} forceColorScheme="dark">
          <AppProvider>{children}</AppProvider>
        </MantineProvider>
      </body>
    </html>
  );
}
