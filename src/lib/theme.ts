import type { MantineThemeOverride } from '@mantine/core';

export const theme: MantineThemeOverride = {
  primaryColor: 'teal',
  fontFamilyMonospace: "Consolas, 'Cascadia Code', monospace",
};

export const DIFFICULTY_COLORS: Record<string, string> = {
  Easy: 'teal',
  Medium: 'yellow',
  Hard: 'red',
};
export const DIFFICULTIES = Object.keys(DIFFICULTY_COLORS);
