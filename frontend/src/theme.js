import { createTheme } from '@mantine/core';

// Colors, fonts and radii come from the Stitch design (dark theme, red accent).
export const theme = createTheme({
  primaryColor: 'accent',
  primaryShade: 5,
  colors: {
    accent: ['#fff1f0', '#ffd9d7', '#ffb8b4', '#fb918c', '#f3706c', '#EB5754', '#d94643', '#b8332f', '#9E1B20', '#6f1216'],
  },
  fontFamily: "'Instrument Sans', system-ui, sans-serif",
  fontFamilyMonospace: "'Source Code Pro', ui-monospace, monospace",
  headings: { fontFamily: "'Wix Madefor Display Variable', 'Wix Madefor Display', sans-serif" },
  defaultRadius: 'xl',
  radius: { xs: '6px', sm: '10px', md: '12px', lg: '16px', xl: '20px' },
});
