import type { Config } from 'tailwindcss'

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eff6ff',
          100: '#dbeafe',
          500: '#3b82f6',
          600: '#2563eb',
          700: '#1d4ed8',
        },
        canvas: 'rgb(var(--color-canvas) / <alpha-value>)',
        band:   'rgb(var(--color-band)   / <alpha-value>)',
      },
      boxShadow: {
        'soft':       'var(--shadow-soft)',
        'soft-sm':    'var(--shadow-soft-sm)',
        'soft-inset': 'var(--shadow-soft-inset)',
        'soft-hover': 'var(--shadow-soft-hover)',
      },
      borderRadius: {
        'xl2': '14px',
      },
      // A story moving into or out of its feature's list (usePresence). The exit
      // folds the row's height away too, so the rows below close up behind it.
      keyframes: {
        'story-in': {
          from: { opacity: '0', transform: 'translateY(-4px)' },
          to: { opacity: '1', transform: 'none' },
        },
        'story-out': {
          from: { opacity: '1', gridTemplateRows: '1fr' },
          to: { opacity: '0', gridTemplateRows: '0fr', transform: 'translateX(12px)' },
        },
      },
      animation: {
        'story-in': 'story-in 200ms ease-out',
        'story-out': 'story-out 200ms ease-in forwards',
      },
    },
  },
  plugins: [require('@tailwindcss/forms')],
}

export default config
