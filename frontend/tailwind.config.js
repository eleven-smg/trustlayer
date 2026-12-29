import { defineConfig } from 'tailwindcss';

/**
 * Design tokens are defined in `src/index.css` via Tailwind v4 `@theme`.
 * This config remains for tooling compatibility and documents the palette.
 */
export default defineConfig({
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        surface: {
          950: '#070b14',
          900: '#0b1120',
          850: '#0f172a',
          800: '#131c31',
          700: '#1e293b',
        },
        brand: {
          50: '#ecfdf5',
          200: '#a7f3d0',
          300: '#6ee7b7',
          400: '#34d399',
          500: '#10b981',
          600: '#059669',
          700: '#047857',
        },
        accent: {
          400: '#818cf8',
          500: '#6366f1',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
});
