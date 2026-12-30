/**
 * Components bind forms. Validation lives in a colocated *.schema.ts file.
 * @typedef {import('estree').Node} Node
 */
'use strict';

const SIGNALS = '@angular/forms/signals';

const ALLOWED_VALUE_IMPORTS = new Set(['form', 'FormField', 'submit']);

const SCHEMA_HELPERS = new Set([
  'apply',
  'applyEach',
  'applyWhen',
  'applyWhenValue',
  'debounce',
  'disabled',
  'email',
  'hidden',
  'max',
  'maxDate',
  'maxLength',
  'metadata',
  'min',
  'minDate',
  'minLength',
  'pattern',
  'readonly',
  'required',
  'schema',
  'validate',
  'validateAsync',
  'validateHttp',
  'validateStandardSchema',
  'validateTree',
]);

/** @param {string} source */
function isSchemaModuleSource(source) {
  return /\.schema(\.ts)?$/.test(source.replaceAll('\\', '/'));
}

/** @param {Node | null | undefined} node */
function peel(node) {
  let current = node;
  while (current) {
    if (current.type === 'TSAsExpression' || current.type === 'TSNonNullExpression') {
      current = current.expression;
      continue;
    }
    if (current.type === 'ChainExpression') {
      current = current.expression;
      continue;
    }
    break;
  }
  return current;
}

/** @param {Node | null | undefined} node */
function calleeName(node) {
  if (!node || node.type !== 'CallExpression') {
    return null;
  }
  const callee = node.callee;
  if (callee.type === 'Identifier') {
    return callee.name;
  }
  return null;
}

/** @param {import('estree').ImportDeclaration} node */
function importedValueNames(node) {
  /** @type {string[]} */
  const names = [];
  for (const specifier of node.specifiers) {
    if (specifier.importKind === 'type') {
      continue;
    }
    if (specifier.type === 'ImportSpecifier') {
      names.push(specifier.local.name);
    } else if (
      specifier.type === 'ImportDefaultSpecifier' ||
      specifier.type === 'ImportNamespaceSpecifier'
    ) {
      names.push(specifier.local.name);
    }
  }
  return names;
}

/** @param {import('estree').ImportDeclaration} node */
function importedValueSpecifiers(node) {
  return node.specifiers.filter((specifier) => specifier.importKind !== 'type');
}

const componentSchema = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'A component may import form, FormField, and submit from @angular/forms/signals. Validation lives in a *.schema.ts file.',
    },
    schema: [],
    messages: {
      import:
        'A component may import form, FormField, and submit from @angular/forms/signals. Put validation in a *.schema.ts file.',
      schema: 'Put validation in a `*.schema.ts` file and import it.',
    },
  },
  create(context) {
    let isComponent = false;
    /** @type {Set<string>} */
    const formAliases = new Set(['form']);
    /** @type {Set<string>} */
    const schemaIds = new Set();
    /** @type {import('estree').ImportDeclaration[]} */
    const signalImports = [];
    /** @type {import('estree').CallExpression[]} */
    const formCalls = [];

    return {
      Decorator(node) {
        if (calleeName(node.expression) === 'Component') {
          isComponent = true;
        }
      },
      ImportDeclaration(node) {
        if (typeof node.source.value !== 'string') {
          return;
        }
        const source = node.source.value;
        if (source === SIGNALS) {
          if (node.importKind === 'type') {
            return;
          }
          signalImports.push(node);
          for (const specifier of importedValueSpecifiers(node)) {
            if (specifier.type !== 'ImportSpecifier') {
              continue;
            }
            const imported =
              specifier.imported.type === 'Identifier' ? specifier.imported.name : null;
            if (imported === 'form') {
              formAliases.add(specifier.local.name);
            }
          }
          return;
        }
        if (node.importKind === 'type') {
          return;
        }
        if (isSchemaModuleSource(source)) {
          for (const name of importedValueNames(node)) {
            schemaIds.add(name);
          }
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type === 'Identifier' && formAliases.has(callee.name)) {
          formCalls.push(node);
        }
      },
      'Program:exit'() {
        if (!isComponent) {
          return;
        }
        for (const call of formCalls) {
          if (call.arguments.length < 2) {
            continue;
          }
          const schemaArg = peel(call.arguments[1]);
          if (schemaArg?.type === 'Identifier' && schemaIds.has(schemaArg.name)) {
            continue;
          }
          context.report({ node: call.arguments[1], messageId: 'schema' });
        }
        for (const node of signalImports) {
          const specifiers = importedValueSpecifiers(node);
          if (specifiers.length === 0) {
            continue;
          }
          if (specifiers.some((specifier) => specifier.type !== 'ImportSpecifier')) {
            context.report({ node, messageId: 'import' });
            continue;
          }
          for (const specifier of specifiers) {
            const imported =
              specifier.imported.type === 'Identifier' ? specifier.imported.name : null;
            if (!imported) {
              context.report({ node: specifier, messageId: 'import' });
              continue;
            }
            if (ALLOWED_VALUE_IMPORTS.has(imported)) {
              continue;
            }
            if (SCHEMA_HELPERS.has(imported) || !ALLOWED_VALUE_IMPORTS.has(imported)) {
              context.report({ node: specifier, messageId: 'import' });
            }
          }
        }
      },
    };
  },
};

module.exports = { componentSchema, ALLOWED_VALUE_IMPORTS, SCHEMA_HELPERS };
