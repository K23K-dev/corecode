import type { Metadata, Viewport } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import { ColorSchemeScript, MantineProvider, mantineHtmlProps } from '@mantine/core';
import AppProvider from '../components/AppProvider';
import { APP_NAME, theme } from '../lib/theme';
import '@fontsource-variable/geist';
import '@mantine/core/styles.css';

export const metadata: Metadata = {
  applicationName: APP_NAME,
  description: 'Practice coding by topic, test your solutions, and track your progress with Hone.',
};

export const viewport: Viewport = { themeColor: '#0e0f11' };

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
