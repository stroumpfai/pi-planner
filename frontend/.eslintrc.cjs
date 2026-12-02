/* ESLint config for the Vite + React + TypeScript frontend.
 * Uses the eslintrc format (the `lint` script passes `--ext ts,tsx`). */
module.exports = {
  root: true,
  env: { browser: true, es2020: true, node: true },
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:react/recommended',
    'plugin:react/jsx-runtime',
    'plugin:react-hooks/recommended',
  ],
  ignorePatterns: [
    'dist',
    'coverage',
    'node_modules',
    '.eslintrc.cjs',
    'src/types/api.generated.ts',
  ],
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
  },
  plugins: ['@typescript-eslint', 'react', 'react-hooks'],
  settings: {
    react: { version: 'detect' },
  },
  rules: {
    // CLAUDE.md: no `any` types
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/no-unused-vars': [
      'error',
      { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
    ],
    // Not needed with the new JSX transform / TypeScript
    'react/prop-types': 'off',
    'react/react-in-jsx-scope': 'off',
    // Failed writes are reported once, app-wide (src/services/queryClient.ts); the
    // wrapper is what tells that report who else is reporting (UX backlog #3).
    'no-restricted-imports': ['error', {
      paths: [{
        name: '@tanstack/react-query',
        importNames: ['useMutation'],
        message: "Import useMutation from '@/hooks/useMutation' — it routes failures to the app-wide error toast.",
      }],
    }],
  },
  overrides: [
    {
      // Test files often define inline mock components without a display name.
      files: ['**/*.test.ts', '**/*.test.tsx', '**/__tests__/**'],
      rules: {
        'react/display-name': 'off',
      },
    },
    {
      files: ['src/hooks/useMutation.ts'],
      rules: { 'no-restricted-imports': 'off' },
    },
  ],
}
