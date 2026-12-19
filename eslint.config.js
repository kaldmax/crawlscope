'use strict';
const js = require('@eslint/js');
const globals = require('globals');

const unusedVars = { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true };

module.exports = [
  { ignores: ['node_modules/', 'dist/', 'screenshots/'] },
  js.configs.recommended,
  {
    rules: {
      // `catch {}` is used on purpose where a failure simply means "no value"
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', unusedVars],
    },
  },
  {
    // main process, crawl engine, tests and config files: Node, CommonJS
    files: ['src/main/**/*.js', 'src/core/**/*.js', 'test/**/*.js', 'bin/**/*.js', 'src/mcp/**/*.js', '*.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
  {
    files: ['src/main/preload.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    // The renderer is plain <script> files that share top-level names (S, App, cs, …), so ESLint
    // cannot tell which globals exist or which top-level declarations another file uses.
    files: ['src/renderer/**/*.js'],
    languageOptions: { sourceType: 'script', globals: globals.browser },
    rules: {
      'no-undef': 'off',
      'no-unused-vars': ['error', { ...unusedVars, vars: 'local' }],
    },
  },
];
