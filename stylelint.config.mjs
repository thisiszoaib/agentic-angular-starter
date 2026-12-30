
/** @type {import('stylelint').Config} */
export default {
  customSyntax: 'postcss-scss',
  ignoreFiles: ['dist/**', 'coverage/**', 'node_modules/**'],
  rules: {
    // Material overrides use token names in mat.*-overrides(). Do not target
    // internal classes, and do not rewrap typography tokens as custom classes.
    'selector-disallowed-list': ['/\\.mat-mdc-/', '/\\.mat-internal/', '/\\.type-/'],
    'declaration-property-value-disallowed-list': {
      font: ['/var\\(--mat-sys-/'],
      'font-size': ['/var\\(--mat-sys-/'],
      'font-family': ['/var\\(--mat-sys-/'],
      'font-weight': ['/var\\(--mat-sys-/'],
      'line-height': ['/var\\(--mat-sys-/'],
      'letter-spacing': ['/var\\(--mat-sys-/'],
    },
  },
  overrides: [
    {
      // Allow the global body rule to use the theme's default typography.
      files: ['**/src/styles.scss'],
      rules: {
        'declaration-property-value-disallowed-list': {
          'font-size': ['/var\\(--mat-sys-/'],
          'font-family': ['/var\\(--mat-sys-/'],
          'font-weight': ['/var\\(--mat-sys-/'],
          'line-height': ['/var\\(--mat-sys-/'],
          'letter-spacing': ['/var\\(--mat-sys-/'],
        },
      },
    },
  ],
};
