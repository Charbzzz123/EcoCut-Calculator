// @ts-check
const eslint = require('@eslint/js');
const { defineConfig } = require('eslint/config');
const tseslint = require('typescript-eslint');
const angular = require('angular-eslint');

module.exports = defineConfig([
  {
    files: ['src/**/*.ts'],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.recommended,
      tseslint.configs.stylistic,
      angular.configs.tsRecommended,
    ],
    processor: angular.processInlineTemplates,
    languageOptions: {
      parserOptions: {
        project: ['tsconfig.json', 'tsconfig.spec.json'],
        tsconfigRootDir: __dirname,
      },
    },
    rules: {
      '@angular-eslint/directive-selector': [
        'error',
        {
          type: 'attribute',
          prefix: 'app',
          style: 'camelCase',
        },
      ],
      '@angular-eslint/component-selector': [
        'error',
        {
          type: 'element',
          prefix: 'app',
          style: 'kebab-case',
        },
      ],
    },
  },
  {
    // Keep the Angular 22 migration's Eager strategy in these existing components until each is reviewed for OnPush.
    files: [
      'src/app/core/app.component.ts',
      'src/app/features/auth/auth-test.component.ts',
      'src/app/features/auth/local-bookings-test.component.ts',
      'src/app/features/communications/postgres-chats-route.component.ts',
      'src/app/features/communications/postgres-held-broadcast.component.ts',
      'src/app/features/home/components/hero-metrics/hero-metrics.component.ts',
      'src/app/features/home/components/hero-metrics/metric-card/metric-card.component.ts',
      'src/app/features/home/components/quick-actions/quick-actions.component.ts',
      'src/app/features/home/home-shell.component.ts',
      'src/app/features/hub/workspace-brand.component.ts',
      'src/app/features/storage/postgres-reconciliation.component.ts',
      'src/app/shared/ui/entry-modal/entry-modal.component.ts',
    ],
    rules: {
      '@angular-eslint/prefer-on-push-component-change-detection': 'off',
    },
  },
  {
    files: ['src/**/*.html'],
    extends: [angular.configs.templateRecommended, angular.configs.templateAccessibility],
    rules: {},
  },
  {
    files: ['server/**/*.ts'],
    extends: [eslint.configs.recommended, tseslint.configs.recommended, tseslint.configs.stylistic],
    languageOptions: {
      parserOptions: {
        project: ['server/tsconfig.json'],
        tsconfigRootDir: __dirname,
      },
    },
  },
]);
