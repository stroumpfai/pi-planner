/* ESLint flat config for the Vite + React + TypeScript frontend. */
import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig([
  globalIgnores(['dist', 'coverage', 'src/types/api.generated.ts']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      react.configs.flat.recommended,
      react.configs.flat['jsx-runtime'],
    ],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    settings: {
      react: { version: 'detect' },
    },
    rules: {
      // The two classic hooks rules, at the levels react-hooks 4's `recommended`
      // set. Version 7's `recommended` adds the React Compiler rules; turning those
      // on is work of its own.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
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
  },
  {
    // A project may call its increments Quarters (plan-sprint-cadence.md, D6): text
    // that names one goes through useIncrementTerm / termOf, never a literal "PI".
    // Pages that span projects say PI on purpose, with a disable comment saying why.
    files: ['src/components/**/*.tsx', 'src/pages/**/*.tsx'],
    ignores: ['**/__tests__/**', '**/*.test.tsx'],
    rules: {
      'no-restricted-syntax': ['error',
        // "PI" or "PIs" as a word — not "PI Planner", the app's name, and not an
        // inTerm() placeholder such as "{PI}".
        ...['JSXText[value=/(?<!\\{)\\bPIs?\\b(?!\\}| Planner)/]',
          'Literal[value=/(?<!\\{)\\bPIs?\\b(?!\\}| Planner)/]',
          'TemplateElement[value.raw=/(?<!\\{)\\bPIs?\\b(?!\\}| Planner)/]',
        ].map((selector) => ({
          selector,
          message: 'Name the increment with useIncrementTerm(projectId) or termOf(project): a project may call its PIs Quarters (D6).',
        })),
      ],
    },
  },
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
])
