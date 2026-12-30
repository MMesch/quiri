// ESLint for the TypeScript sources and the runtime files (plain JavaScript evaluated in a realm).
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/',
      '**/lib/',
      '**/dist/',
      'packages/quiri/assets/',
      'packages/quiri/vendor/',
      'packages/quiri/src/runtime/text.ts',
      'packages/quiri/src/libs/compiled.ts',
      '**/labextension/',
      'packages/jupyter/quiri_kernel/server/',
      'site/_build/',
      'site/index.html',
      'site/boot.js',
      'notebooks/content/'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      // loose typing is being reduced step by step: visible, not blocking
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }
      ],
      'no-empty': ['error', { allowEmptyCatch: true }]
    }
  },
  {
    // the runtimes: one expression each, evaluated as a script in the session's realm
    files: ['packages/quiri/src/runtime/*.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, ...globals.node } },
    rules: { 'no-unused-expressions': 'off', '@typescript-eslint/no-unused-expressions': 'off' }
  }
);
