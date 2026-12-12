import type { MantineColorsTuple, MantineThemeOverride } from '@mantine/core';

export const APP_NAME = 'Hone';

export const lavender: MantineColorsTuple = [
  '#f6f3ff',
  '#ede8ff',
  '#e3daff',
  '#d7caff',
  '#cdbfff',
  '#c2b2ff',
  '#baa8ff',
  '#ab95ff',
  '#9879fe',
  '#714cd6',
];

export const theme: MantineThemeOverride = {
  primaryColor: 'lavender',
  primaryShade: 6,
  autoContrast: true,
  colors: {
    lavender,
    dark: [
      '#e7e7ed',
      '#c5c6cf',
      '#a2a4b1',
      '#717481',
      '#393b45',
      '#2b2d36',
      '#23242c',
      '#1c1d23',
      '#151619',
      '#0e0f11',
    ],
  },
  fontFamily: "'Geist Variable', system-ui, sans-serif",
  fontFamilyMonospace: "Consolas, 'Cascadia Code', monospace",
};

export const DIFFICULTY_COLORS: Record<string, string> = {
  Easy: 'teal',
  Medium: 'yellow',
  Hard: 'red',
};
export const DIFFICULTIES = Object.keys(DIFFICULTY_COLORS);
