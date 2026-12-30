'use strict';

const { test } = require('node:test');
const { RuleTester } = require('eslint');
const parser = require('@typescript-eslint/parser');
const { componentSchema } = require('./component-schema');

const filename = 'src/app/features/demo/demo.component.ts';

const tester = new RuleTester({
  languageOptions: {
    parser,
    parserOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
  },
});

const component = (body, extraImports = '') => `
import { Component } from '@angular/core';
${extraImports}
@Component({ selector: 'app-demo', template: '' })
export class Demo {
  ${body}
}
`;

test('agentic/component-schema', () => {
  tester.run('component-schema', componentSchema, {
    valid: [
      {
        filename,
        code: component('readonly draft = form(this.model);', "import { form, FormField } from '@angular/forms/signals';"),
      },
      {
        filename,
        code: component(
          'readonly draft = form(this.model, clientDraftSchema);',
          "import { form, FormField, submit } from '@angular/forms/signals';\nimport { clientDraftSchema } from './client-form.schema';",
        ),
      },
      {
        filename,
        code: component(
          'readonly draft = form(this.model, clientDraftSchema);',
          "import { form } from '@angular/forms/signals';\nimport { clientDraftSchema as clientDraftSchema } from './client-form.schema.ts';",
        ),
      },
      {
        filename,
        code: `
import { Component } from '@angular/core';
import { FormField } from '@angular/forms/signals';
import type { FieldTree } from '@angular/forms/signals';
@Component({ selector: 'app-demo', template: '' })
export class Demo {
  readonly field = FormField;
}
`,
      },
      {
        filename: 'src/app/features/demo/demo.schema.ts',
        code: `
import { email, min, required, schema } from '@angular/forms/signals';
export const demoSchema = schema((row) => {
  required(row.name);
  email(row.email);
  min(row.rate, 0);
});
`,
      },
    ],
    invalid: [
      {
        filename,
        code: component(
          '',
          "import { form, required } from '@angular/forms/signals';",
        ),
        errors: [{ messageId: 'import' }],
      },
      {
        filename,
        code: component(
          '',
          "import { schema, min, applyEach } from '@angular/forms/signals';",
        ),
        errors: [{ messageId: 'import' }, { messageId: 'import' }, { messageId: 'import' }],
      },
      {
        filename,
        code: component(
          'readonly draft = form(this.model, () => {});',
          "import { form } from '@angular/forms/signals';",
        ),
        errors: [
          {
            message: 'Put validation in a `*.schema.ts` file and import it.',
          },
        ],
      },
      {
        filename,
        code: component(
          'readonly draft = form(this.model, schema(() => {}));',
          "import { form, schema } from '@angular/forms/signals';",
        ),
        errors: [{ messageId: 'import' }, { messageId: 'schema' }],
      },
      {
        filename,
        code: component(
          `readonly local = schema(() => {});
  readonly draft = form(this.model, this.local);`,
          "import { form, schema } from '@angular/forms/signals';",
        ),
        errors: [{ messageId: 'import' }, { messageId: 'schema' }],
      },
      {
        filename,
        code: component(
          'readonly draft = form(this.model, notASchema);',
          "import { form } from '@angular/forms/signals';\nimport { notASchema } from './helpers';",
        ),
        errors: [{ messageId: 'schema' }],
      },
    ],
  });
});
