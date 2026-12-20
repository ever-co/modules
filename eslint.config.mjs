// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import parser from '@typescript-eslint/parser';

export default [
  { ignores: ['**/dist/**', '**/node_modules/**', '.nx/**'] },
  {
    files: ['tools/**/*.{cjs,mjs}', 'test/**/*.{cjs,mjs}', 'packages/**/*.ts', 'adapters/**/*.ts'],
    languageOptions: { parser, ecmaVersion: 'latest' },
    rules: { 'no-eval': 'error', 'no-implied-eval': 'error', 'no-debugger': 'error' },
  },
  {
    files: ['packages/*/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [
        '@gauzy/*', '@ever-works/*', '@ever-demand/*', '@ever-co/*/src/*', '@ever-co/*/dist/*',
      ] }],
      'no-restricted-globals': ['error', 'process'],

    },
  },
];
