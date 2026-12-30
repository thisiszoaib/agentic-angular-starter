/**
 * Rules derived from CODING-STANDARDS.md that no published plugin covers.
 * @type {import('eslint').ESLint.Plugin}
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const componentRules = require('./component-rules');

/** @param {import('estree').Node & { key?: import('estree').Node }} node */
function propertyName(node) {
  const key = node.key;
  if (!key) {
    return null;
  }
  if (key.type === 'Identifier') {
    return key.name;
  }
  if (key.type === 'Literal' && typeof key.value === 'string') {
    return key.value;
  }
  return null;
}

/** @param {import('estree').Node | null | undefined} node */
function calleeName(node) {
  if (!node || node.type !== 'CallExpression') {
    return null;
  }
  const callee = node.callee;
  if (callee.type === 'Identifier') {
    return callee.name;
  }
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier'
  ) {
    return callee.property.name;
  }
  return null;
}

/**
 * @param {import('estree').Node} node
 * @param {ReadonlySet<string>} names
 */
function isInsideCall(node, names) {
  let current = node.parent;
  while (current) {
    const name = calleeName(current);
    if (name && names.has(name)) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

/**
 * @param {string} message
 * @param {'problem' | 'suggestion'} type
 * @param {(context: import('eslint').Rule.RuleContext) => import('eslint').Rule.RuleListener} create
 * @returns {import('eslint').Rule.RuleModule}
 */
function rule(message, type, create) {
  return {
    meta: {
      type,
      docs: { description: message },
      schema: [],
      messages: { forbid: message },
    },
    create,
  };
}

const RENDER_HOOKS = new Set(['afterNextRender', 'afterRenderEffect']);
const SIGNAL_STORE = new Set(['signalStore']);
const RESOURCE_CONSTRUCTORS = new Set(['resource', 'httpResource']);

/**
 * @param {import('estree').Node & { decorators?: { expression: import('estree').Node }[] }} node
 */
function hasServiceDecorator(node) {
  const decorators = node.decorators ?? [];
  return decorators.some((decorator) => {
    const expression = decorator.expression;
    if (expression.type === 'Identifier') {
      return expression.name === 'Service';
    }
    return calleeName(expression) === 'Service';
  });
}

/** @param {import('estree').Node} node */
function nearestClass(node) {
  let current = node.parent;
  while (current) {
    if (current.type === 'ClassDeclaration' || current.type === 'ClassExpression') {
      return current;
    }
    current = current.parent;
  }
  return null;
}

/** @param {import('estree').Node | null | undefined} node */
function isCreateResourceCall(node) {
  if (!node || node.type !== 'CallExpression') {
    return false;
  }
  const name = calleeName(node);
  return name !== null && /^create.*Resource$/.test(name);
}

/** @param {import('estree').CallExpression} node */
function isExtendResourceArgument(node) {
  const parent = node.parent;
  if (!parent || parent.type !== 'CallExpression' || calleeName(parent) !== 'extendResource') {
    return false;
  }
  return parent.arguments[0] === node;
}

const COMPONENT_IO = {
  '@angular/common/http': {
    HttpClient: 'Components do not call HTTP. Go through a store method; services own HTTP.',
  },
  '@angular/material/snack-bar': {
    MatSnackBar: 'Stores own snackbars. Components fire events and stay thin.',
  },
};

/**
 * @param {string} source
 * @returns {string | null}
 */
function ioModuleMessage(source) {
  if (source === 'firebase' || source.startsWith('firebase/')) {
    return 'Components do not call persistence. Services own Firebase and other storage.';
  }
  if (source === '@angular/fire' || source.startsWith('@angular/fire/')) {
    return 'Components do not call persistence. Services own Firebase and other storage.';
  }
  if (source === 'stripe' || source.startsWith('@stripe/')) {
    return 'Components do not call payment APIs. Services own that I/O.';
  }
  return null;
}

/** @param {string} source */
function isOwnModule(source) {
  return source.startsWith('.') || source.startsWith('src/') || source.includes('/app/');
}

const SERVICE_IMPORT =
  'Do not import a service in a component. Only a store imports a service.';

/**
 * @typedef {{
 *   services: Set<string>,
 *   defaultService: boolean,
 *   reexports: { exported: string, local: string, module: string }[],
 *   starExports: string[],
 * }} ServiceExports
 */

/** @type {Map<string, ServiceExports | null>} */
const serviceExportCache = new Map();

/**
 * @param {import('estree').ImportDeclaration & { importKind?: string }} node
 * @param {string} source
 * @param {{ node: import('estree').Node, source: string, exportName: string }[]} serviceImports
 */
function rememberServiceImports(node, source, serviceImports) {
  if (node.importKind === 'type' || !source.startsWith('.')) {
    return;
  }
  for (const specifier of node.specifiers) {
    if ('importKind' in specifier && specifier.importKind === 'type') {
      continue;
    }
    if (specifier.type === 'ImportSpecifier' && specifier.imported.type === 'Identifier') {
      serviceImports.push({ node: specifier, source, exportName: specifier.imported.name });
      continue;
    }
    if (specifier.type === 'ImportDefaultSpecifier') {
      serviceImports.push({ node: specifier, source, exportName: 'default' });
      continue;
    }
    if (specifier.type === 'ImportNamespaceSpecifier') {
      serviceImports.push({ node: specifier, source, exportName: '*' });
    }
  }
}

/**
 * @param {string} fromFile
 * @param {string} source
 * @returns {string | null}
 */
function resolveAppModule(fromFile, source) {
  if (!source.startsWith('.')) {
    return null;
  }
  const base = path.resolve(path.dirname(fromFile), source);
  for (const candidate of [`${base}.ts`, path.join(base, 'index.ts')]) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * @param {string} filePath
 * @param {string} exportName
 * @param {Set<string>} seen
 * @returns {boolean}
 */
function fileExportsService(filePath, exportName, seen) {
  const key = `${filePath}#${exportName}`;
  if (seen.has(key)) {
    return false;
  }
  seen.add(key);
  const info = readServiceExports(filePath);
  if (!info) {
    return false;
  }
  if (exportName === '*') {
    if (info.services.size > 0 || info.defaultService) {
      return true;
    }
  } else if (exportName === 'default') {
    if (info.defaultService) {
      return true;
    }
  } else if (info.services.has(exportName)) {
    return true;
  }
  const forwarded =
    exportName === '*'
      ? info.reexports
      : info.reexports.filter((item) => item.exported === exportName);
  for (const item of forwarded) {
    const next = resolveAppModule(filePath, item.module);
    if (next && fileExportsService(next, item.local, seen)) {
      return true;
    }
  }
  for (const moduleName of info.starExports) {
    const next = resolveAppModule(filePath, moduleName);
    if (next && fileExportsService(next, exportName, seen)) {
      return true;
    }
  }
  return false;
}

/**
 * @param {string} filePath
 * @returns {ServiceExports | null}
 */
function readServiceExports(filePath) {
  if (serviceExportCache.has(filePath)) {
    return serviceExportCache.get(filePath) ?? null;
  }
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch {
    serviceExportCache.set(filePath, null);
    return null;
  }
  const sourceFile = ts.createSourceFile(
    filePath,
    text,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS,
  );
  /** @type {Set<string>} */
  const localServices = new Set();
  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement) || !statement.name || !isServiceClass(statement)) {
      continue;
    }
    localServices.add(statement.name.text);
  }

  /** @type {Set<string>} */
  const services = new Set();
  let defaultService = false;
  /** @type {{ exported: string, local: string, module: string }[]} */
  const reexports = [];
  /** @type {string[]} */
  const starExports = [];

  for (const statement of sourceFile.statements) {
    if (ts.isClassDeclaration(statement) && statement.name && localServices.has(statement.name.text)) {
      const modifiers = ts.getModifiers(statement) ?? [];
      const exported = modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
      const isDefault = modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword);
      if (exported) {
        services.add(statement.name.text);
      }
      if (isDefault) {
        defaultService = true;
      }
    }
    if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression)) {
      if (localServices.has(statement.expression.text)) {
        defaultService = true;
      }
      continue;
    }
    if (!ts.isExportDeclaration(statement) || statement.isTypeOnly) {
      continue;
    }
    if (!statement.exportClause || !ts.isNamedExports(statement.exportClause)) {
      if (!statement.exportClause && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        starExports.push(statement.moduleSpecifier.text);
      }
      continue;
    }
    for (const element of statement.exportClause.elements) {
      if (element.isTypeOnly) {
        continue;
      }
      const exported = identifierText(element.name);
      const local = element.propertyName ? identifierText(element.propertyName) : exported;
      if (!exported || !local) {
        continue;
      }
      if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        reexports.push({ exported, local, module: statement.moduleSpecifier.text });
        continue;
      }
      if (localServices.has(local)) {
        services.add(exported);
      }
    }
  }

  const info = { services, defaultService, reexports, starExports };
  serviceExportCache.set(filePath, info);
  return info;
}

/**
 * @param {ts.ClassDeclaration} node
 * @returns {boolean}
 */
function isServiceClass(node) {
  const decorators = ts.getDecorators(node) ?? [];
  return decorators.some((decorator) => {
    const expression = decorator.expression;
    if (ts.isIdentifier(expression)) {
      return expression.text === 'Service';
    }
    return (
      ts.isCallExpression(expression) &&
      ts.isIdentifier(expression.expression) &&
      expression.expression.text === 'Service'
    );
  });
}

/**
 * @param {ts.Node} node
 * @returns {string | null}
 */
function identifierText(node) {
  return ts.isIdentifier(node) ? node.text : null;
}

const STORE_FEATURES = ['withState', 'withProps', 'withComputed', 'withMethods', 'withHooks'];
const INJECT_FEATURES = new Set(['withState', 'withProps', 'withComputed', 'withMethods']);
const RESOURCE_READS = new Set(['isLoading', 'error', 'value', 'hasValue']);
const REACTIVE_OPERATORS = new Set([
  'afterClosed',
  'debounceTime',
  'auditTime',
  'switchMap',
  'exhaustMap',
  'concatMap',
  'mergeMap',
  'distinctUntilChanged',
]);
const LOADING_SIGNALS = new Set(['isLoading', 'loading', 'loadError']);

/** @param {import('estree').Node} node @param {(node: import('estree').Node) => void} visit */
function walk(node, visit) {
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === 'parent') {
      continue;
    }
    const value = /** @type {unknown} */ (node)[key];
    if (Array.isArray(value)) {
      for (const child of value) {
        if (isNode(child)) {
          walk(child, visit);
        }
      }
    } else if (isNode(value)) {
      walk(value, visit);
    }
  }
}

/** @param {unknown} value */
function isNode(value) {
  return (
    typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
  );
}

/** @param {import('estree').Node} node */
function featureOf(node) {
  let current = node.parent;
  while (current) {
    const name = calleeName(current);
    if (name && STORE_FEATURES.includes(name)) {
      return name;
    }
    current = current.parent;
  }
  return null;
}

/**
 * @param {import('estree').Node} node
 * @returns {import('estree').ArrowFunctionExpression | import('estree').FunctionExpression | null}
 */
function featureCallback(node) {
  if (node.type !== 'CallExpression') {
    return null;
  }
  const callback = node.arguments[0];
  if (
    callback &&
    (callback.type === 'ArrowFunctionExpression' || callback.type === 'FunctionExpression')
  ) {
    return callback;
  }
  return null;
}

/** @param {import('estree').Identifier | import('estree').AssignmentPattern | import('estree').RestElement | import('estree').Pattern} param */
function paramIdentifier(param) {
  if (!param) {
    return null;
  }
  if (param.type === 'Identifier') {
    return param.name;
  }
  if (param.type === 'AssignmentPattern' && param.left.type === 'Identifier') {
    return param.left.name;
  }
  return null;
}

/** @param {import('estree').CallExpression} node */
function isDefaultParamInject(node) {
  const assignment = node.parent;
  if (
    !assignment ||
    assignment.type !== 'AssignmentPattern' ||
    assignment.right !== node ||
    assignment.left.type !== 'Identifier'
  ) {
    return false;
  }
  const fn = assignment.parent;
  if (
    !fn ||
    (fn.type !== 'ArrowFunctionExpression' && fn.type !== 'FunctionExpression') ||
    !fn.params.includes(assignment)
  ) {
    return false;
  }
  const feature = fn.parent;
  return (
    !!feature &&
    feature.type === 'CallExpression' &&
    feature.arguments[0] === fn &&
    INJECT_FEATURES.has(calleeName(feature) ?? '')
  );
}

/** @param {import('estree').Node | null | undefined} node */
function isExtendResourceCall(node) {
  return !!node && node.type === 'CallExpression' && calleeName(node) === 'extendResource';
}

/** @param {import('estree').Node | null | undefined} node */
function isRxMethodCall(node) {
  return !!node && node.type === 'CallExpression' && calleeName(node) === 'rxMethod';
}

/**
 * @param {import('estree').Node} node
 * @param {string} storeName
 * @param {ReadonlySet<string>} props
 * @param {ReadonlyMap<string, string>} paramToProp
 */
function resourcePropOf(node, storeName, props, paramToProp) {
  if (!node) {
    return null;
  }
  if (node.type === 'Identifier' && paramToProp.has(node.name)) {
    return paramToProp.get(node.name) ?? null;
  }
  if (
    node.type === 'MemberExpression' &&
    !node.computed &&
    node.object.type === 'Identifier' &&
    node.object.name === storeName &&
    node.property.type === 'Identifier' &&
    props.has(node.property.name)
  ) {
    return node.property.name;
  }
  return null;
}

/** @param {import('estree').Program} program */
function fileFunctions(program) {
  /** @type {Map<string, import('estree').FunctionDeclaration>} */
  const fns = new Map();
  for (const stmt of program.body) {
    if (stmt.type === 'FunctionDeclaration' && stmt.id) {
      fns.set(stmt.id.name, stmt);
    }
  }
  return fns;
}

/** @param {import('estree').Program} program */
function importedNames(program) {
  /** @type {Set<string>} */
  const names = new Set();
  for (const stmt of program.body) {
    if (stmt.type !== 'ImportDeclaration') {
      continue;
    }
    for (const specifier of stmt.specifiers) {
      names.add(specifier.local.name);
    }
  }
  return names;
}

/**
 * @param {import('estree').Node} body
 * @returns {import('estree').ObjectExpression | null}
 */
function returnedObject(body) {
  if (body.type === 'ObjectExpression') {
    return body;
  }
  if (body.type !== 'BlockStatement') {
    return null;
  }
  for (let index = body.body.length - 1; index >= 0; index -= 1) {
    const stmt = body.body[index];
    if (stmt.type === 'ReturnStatement') {
      return stmt.argument && stmt.argument.type === 'ObjectExpression' ? stmt.argument : null;
    }
  }
  return null;
}

/** @param {import('estree').Node | null | undefined} node */
function isResourceSnapshot(node) {
  if (!node || node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') {
    return false;
  }
  const name = node.callee.property.type === 'Identifier' ? node.callee.property.name : null;
  return name === 'value' || name === 'isLoading' || name === 'error' || name === 'hasValue';
}

module.exports = {
  meta: { name: 'agentic' },
  rules: {
    'no-external-template': rule(
      'Always use an inline template. Do not set templateUrl.',
      'problem',
      (context) => ({
        Decorator(node) {
          if (calleeName(node.expression) !== 'Component') {
            return;
          }
          const metadata = node.expression.arguments[0];
          if (!metadata || metadata.type !== 'ObjectExpression') {
            return;
          }
          for (const prop of metadata.properties) {
            if (prop.type === 'Property' && propertyName(prop) === 'templateUrl') {
              context.report({ node: prop, messageId: 'forbid' });
            }
          }
        },
      }),
    ),

    'no-component-styles': rule(
      'Do not set styles, styleUrl, or styleUrls. Layout styling is Tailwind utilities. Disable this rule on a property only when it holds an animation.',
      'problem',
      (context) => ({
        Decorator(node) {
          if (calleeName(node.expression) !== 'Component') {
            return;
          }
          const metadata = node.expression.arguments[0];
          if (!metadata || metadata.type !== 'ObjectExpression') {
            return;
          }
          for (const prop of metadata.properties) {
            if (prop.type !== 'Property') {
              continue;
            }
            const name = propertyName(prop);
            if (name === 'styles' || name === 'styleUrl' || name === 'styleUrls') {
              context.report({ node: prop, messageId: 'forbid' });
            }
          }
        },
      }),
    ),

    'no-eager-route-component': rule(
      'Lazy-load feature routes with loadComponent or loadChildren. Do not set component.',
      'problem',
      (context) => ({
        Property(node) {
          if (propertyName(node) === 'component') {
            context.report({ node, messageId: 'forbid' });
          }
        },
      }),
    ),

    'no-params-change-resolvers': rule(
      "Do not set runGuardsAndResolvers to 'paramsChange'. Keep the route component mounted when only a param changes.",
      'problem',
      (context) => ({
        Property(node) {
          if (
            propertyName(node) === 'runGuardsAndResolvers' &&
            node.value.type === 'Literal' &&
            node.value.value === 'paramsChange'
          ) {
            context.report({ node, messageId: 'forbid' });
          }
        },
      }),
    ),

    'no-resource-outside-service': rule(
      'The service that owns the data creates the resource. Call resource() or httpResource() only inside a @Service class.',
      'problem',
      (context) => {
        /** @type {WeakSet<import('estree').Node>} */
        const serviceClasses = new WeakSet();
        /** @type {import('estree').CallExpression[]} */
        const calls = [];

        /**
         * @param {import('estree').Node & { decorators?: { expression: import('estree').Node }[] }} node
         */
        function markService(node) {
          if (hasServiceDecorator(node)) {
            serviceClasses.add(node);
          }
        }

        return {
          ClassDeclaration: markService,
          ClassExpression: markService,
          CallExpression(node) {
            const name = calleeName(node);
            if (name && RESOURCE_CONSTRUCTORS.has(name)) {
              calls.push(node);
            }
          },
          'Program:exit'() {
            for (const call of calls) {
              const classNode = nearestClass(call);
              if (classNode && serviceClasses.has(classNode)) {
                continue;
              }
              context.report({ node: call, messageId: 'forbid' });
            }
          },
        };
      },
    ),

    'extend-resource-from-factory': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Inside a signal store, pass a create*Resource() call to extendResource().',
        },
        schema: [],
        messages: {
          extend: 'Pass a create*Resource() call to extendResource().',
          wrap: 'Call create*Resource() only as the argument to extendResource().',
        },
      },
      create(context) {
        return {
          CallExpression(node) {
            if (!isInsideCall(node, SIGNAL_STORE)) {
              return;
            }
            if (calleeName(node) === 'extendResource') {
              if (!isCreateResourceCall(node.arguments[0])) {
                context.report({ node, messageId: 'extend' });
              }
              return;
            }
            if (isCreateResourceCall(node) && !isExtendResourceArgument(node)) {
              context.report({ node, messageId: 'wrap' });
            }
          },
        };
      },
    },

    'no-signal-write-in-effect': rule(
      'Do not copy a signal into another with effect(). Use computed() or linkedSignal(). effect() only pushes state into a non-signal API.',
      'problem',
      (context) => ({
        CallExpression(node) {
          const name = calleeName(node);
          if (name !== 'set' && name !== 'update') {
            return;
          }
          if (name === 'set' && node.arguments.length >= 2) {
            return;
          }
          if (!isInsideCall(node, new Set(['effect']))) {
            return;
          }
          context.report({ node, messageId: 'forbid' });
        },
      }),
    ),

    'no-document-title': rule(
      'TitleStrategy is the only document.title writer.',
      'problem',
      (context) => ({
        AssignmentExpression(node) {
          const left = node.left;
          if (
            left.type !== 'MemberExpression' ||
            left.computed ||
            left.property.type !== 'Identifier' ||
            left.property.name !== 'title'
          ) {
            return;
          }
          const object = left.object;
          const writesDocument =
            (object.type === 'Identifier' && object.name === 'document') ||
            (object.type === 'MemberExpression' &&
              !object.computed &&
              object.property.type === 'Identifier' &&
              object.property.name === 'document');
          if (writesDocument) {
            context.report({ node, messageId: 'forbid' });
          }
        },
      }),
    ),

    'focus-after-render': rule(
      'Move focus and call scrollIntoView from afterNextRender or afterRenderEffect, with an explicit read or write phase.',
      'suggestion',
      (context) => ({
        CallExpression(node) {
          const name = calleeName(node);
          if (name !== 'focus' && name !== 'scrollIntoView') {
            return;
          }
          if (isInsideCall(node, RENDER_HOOKS)) {
            return;
          }
          context.report({ node, messageId: 'forbid' });
        },
      }),
    ),

    'component-imports': componentRules.componentImports,
    'component-shape': componentRules.componentShape,
    'component-max-lines': componentRules.componentMaxLines,
    'component-schema': require('./component-schema').componentSchema,

    'file-placement': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'A *.store.ts file and a @Service / *.service.ts file live in core/ or features/<name>/, not shared/ or the app root.',
        },
        schema: [],
        messages: {
          store:
            'A *.store.ts file must live in core/ or features/<name>/, not shared/ or the app root.',
          service:
            'A @Service or *.service.ts file must live in core/ or features/<name>/, not shared/ or the app root.',
        },
      },
      create(context) {
        const filename = String(context.filename ?? '').replaceAll('\\', '/');
        const allowed =
          /\/src\/app\/core\//.test(filename) || /\/src\/app\/features\/[^/]+\//.test(filename);
        return {
          Program(node) {
            if (filename.endsWith('.store.ts') && !allowed) {
              context.report({ node, messageId: 'store' });
            }
            if (filename.endsWith('.service.ts') && !allowed) {
              context.report({ node, messageId: 'service' });
            }
          },
          'ClassDeclaration, ClassExpression'(node) {
            if (!hasServiceDecorator(node) || allowed || filename.endsWith('.service.ts')) {
              return;
            }
            context.report({ node, messageId: 'service' });
          },
        };
      },
    },

    'component-no-io': rule(
      'Components do not import services. Only a store imports a service. Components also do not call analytics, persistence, or HTTP.',
      'problem',
      (context) => {
        /** @type {{ node: import('estree').Node, message: string }[]} */
        const hits = [];
        /** @type {{ node: import('estree').Node, source: string, exportName: string }[]} */
        const serviceImports = [];
        let isComponent = false;

        return {
          ImportDeclaration(node) {
            if (typeof node.source.value !== 'string') {
              return;
            }
            const source = node.source.value;
            const moduleMessage = ioModuleMessage(source);
            if (moduleMessage) {
              hits.push({ node, message: moduleMessage });
            }
            const named = COMPONENT_IO[source];
            if (named) {
              for (const specifier of node.specifiers) {
                if (
                  specifier.type !== 'ImportSpecifier' ||
                  specifier.imported.type !== 'Identifier'
                ) {
                  continue;
                }
                const message = named[specifier.imported.name];
                if (message) {
                  hits.push({ node: specifier, message });
                }
              }
            }
            rememberServiceImports(node, source, serviceImports);
          },
          CallExpression(node) {
            if (calleeName(node) === 'fetch') {
              hits.push({
                node,
                message:
                  'Components do not call HTTP. Go through a store method; services own HTTP.',
              });
            }
          },
          Decorator(node) {
            if (calleeName(node.expression) === 'Component') {
              isComponent = true;
            }
          },
          'Program:exit'() {
            if (!isComponent) {
              return;
            }
            const filename = context.filename;
            if (filename && filename !== '<input>') {
              for (const imported of serviceImports) {
                const resolved = resolveAppModule(filename, imported.source);
                if (!resolved || !fileExportsService(resolved, imported.exportName, new Set())) {
                  continue;
                }
                hits.push({ node: imported.node, message: SERVICE_IMPORT });
              }
            }
            for (const hit of hits) {
              context.report({ node: hit.node, message: hit.message });
            }
          },
        };
      },
    ),

    'no-own-module-mock': rule(
      'Mock only system boundaries, such as HTTP, Firebase, Stripe, time, and randomness. Do not mock your own stores, services, or components.',
      'problem',
      (context) => ({
        CallExpression(node) {
          if (calleeName(node) !== 'mock' || node.callee.type !== 'MemberExpression') {
            return;
          }
          const object = node.callee.object;
          if (object.type !== 'Identifier' || object.name !== 'vi') {
            return;
          }
          const source = node.arguments[0];
          if (
            source &&
            source.type === 'Literal' &&
            typeof source.value === 'string' &&
            isOwnModule(source.value)
          ) {
            context.report({ node, messageId: 'forbid' });
          }
        },
      }),
    ),

    'no-error-message-assert': rule(
      'Assert the error type, not the message text. Use toThrow(SomeError).',
      'problem',
      (context) => ({
        CallExpression(node) {
          const name = calleeName(node);
          if (name !== 'toThrow' && name !== 'toThrowError') {
            return;
          }
          const expected = node.arguments[0];
          if (!expected) {
            return;
          }
          if (
            expected.type === 'Literal' ||
            expected.type === 'TemplateLiteral' ||
            expected.type === 'NewExpression'
          ) {
            context.report({ node, messageId: 'forbid' });
          }
        },
      }),
    ),

    'no-dom-query-in-spec': rule(
      'Prefer Angular Material harnesses (TestbedHarnessEnvironment) over querySelector on Material internals.',
      'suggestion',
      (context) => ({
        CallExpression(node) {
          const name = calleeName(node);
          if (name === 'querySelector' || name === 'querySelectorAll') {
            context.report({ node, messageId: 'forbid' });
          }
        },
      }),
    ),

    'require-role-name': rule(
      "Give getByRole an accessible name, for example getByRole('combobox', { name: 'Theme' }).",
      'problem',
      (context) => ({
        CallExpression(node) {
          if (calleeName(node) !== 'getByRole') {
            return;
          }
          const options = node.arguments[1];
          if (!options) {
            context.report({ node, messageId: 'forbid' });
            return;
          }
          if (options.type !== 'ObjectExpression') {
            return;
          }
          const named = options.properties.some(
            (prop) => prop.type === 'Property' && propertyName(prop) === 'name',
          );
          if (!named) {
            context.report({ node, messageId: 'forbid' });
          }
        },
      }),
    ),

    'no-select-option': rule(
      "selectOption() only works on a native <select>. Open the combobox, then getByRole('option', { name }).",
      'suggestion',
      (context) => ({
        CallExpression(node) {
          if (calleeName(node) === 'selectOption') {
            context.report({ node, messageId: 'forbid' });
          }
        },
      }),
    ),

    'signal-store': {
      meta: {
        type: 'problem',
        docs: { description: 'NgRx signal store shape from CODING-STANDARDS.md.' },
        schema: [],
        messages: {
          file: 'Define a signalStore in a *.store.ts file.',
          order:
            'Keep this order, and omit a feature the store does not use: withState, withProps, withComputed, one withMethods, withHooks.',
          repeat: 'Use each store feature once. A store has one withMethods.',
          feature:
            'A signalStore only uses withState, withProps, withComputed, withMethods, and withHooks.',
          callback: 'Pass a function to {{feature}}.',
          root: "providedIn: 'root' is only for a store in core/.",
          inject:
            'Inject dependencies as default parameters of withState, withProps, withComputed, or withMethods. Do not call inject() inside the factory body.',
          getState: 'Prefer store properties (store.system) over getState(store).',
          effect:
            'Do not use effect() or toObservable inside a signal store. Wire an rxMethod from onInit.',
          signal:
            'Do not call signal() inside a store. Put writable state in withState and update it with patchState.',
          defer:
            'Do not wrap one Promise in defer(() => from(promise)) only to tap and catchError.',
          rxMethod: 'Define each rxMethod as a const inside withMethods.',
          reactive:
            'Use rxMethod when a flow uses afterClosed(), or an operator such as debounceTime or switchMap. Use an async method for a one-off action.',
          methods:
            'Define every method as a const in withMethods and finish with one shorthand return.',
          private:
            'Leave a private const out of the return. Return an _-prefixed const only when it is an rxMethod onInit wires.',
          sibling: 'Do not call store.{{name}} from inside withMethods. Call the const.',
          hooks:
            'Wire an rxMethod from onInit by passing the signal (store.autoSave(store.currentConfig)). Do not create it there.',
          resource: 'Hold a resource in withProps under an _-prefixed name.',
          reads:
            'Expose a resource value, isLoading, and error through withComputed. Live reads stay on the resource.',
          snapshot:
            "Do not copy a resource's value, isLoading, or error into withState or patchState.",
          patch: 'Update withState with patchState. Do not call set() or update() on a state key.',
          deep: 'Prefer the deep signal (store.{{name}}.{{child}}()) over reading {{child}} off store.{{name}}().',
          dialog:
            'Import the dialog component at the top of the store file and pass that import to open().',
        },
      },
      create(context) {
        return {
          CallExpression(node) {
            if (calleeName(node) !== 'signalStore') {
              return;
            }
            checkSignalStore(context, node);
          },
        };
      },
    },

    'component-no-owned-loading': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'A component does not own loading or error signals. That state lives on a store.',
        },
        schema: [],
        messages: {
          forbid:
            'A component does not own loading or error state. Put the async flow on a colocated store.',
        },
      },
      create(context) {
        /** @type {boolean} */
        let component = false;
        return {
          Decorator(node) {
            if (calleeName(node.expression) === 'Component') {
              component = true;
            }
          },
          PropertyDefinition(node) {
            if (!component || calleeName(node.value) !== 'signal') {
              return;
            }
            const name = propertyName(node);
            if (name && LOADING_SIGNALS.has(name)) {
              context.report({ node, messageId: 'forbid' });
            }
          },
          MethodDefinition(node) {
            if (!component || !node.value.async) {
              return;
            }
            walk(node.value, (child) => {
              if (child.type !== 'CallExpression') {
                return;
              }
              const name = calleeName(child);
              if (name !== 'set' && name !== 'update') {
                return;
              }
              const object = child.callee.type === 'MemberExpression' ? child.callee.object : null;
              const target =
                object && object.type === 'MemberExpression' && !object.computed
                  ? object.property.type === 'Identifier'
                    ? object.property.name
                    : null
                  : null;
              if (target && LOADING_SIGNALS.has(target)) {
                context.report({ node: child, messageId: 'forbid' });
              }
            });
          },
        };
      },
    },

    // Off in eslint.config.js until the allowlist is reviewed.
    'component-no-store-computed': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'A component computed may read inputs, models, and local signals. It may not read an injected *Store, a field copied off that store (this.requests = this.store.requests), or another computed that already does.',
        },
        schema: [],
        messages: {
          derived:
            'Derive this on the store. This computed reads {{name}}, which is the store or derived from it. A component computed may only read inputs, models, and local signals.',
        },
      },
      create(context) {
        return {
          'ClassDeclaration, ClassExpression'(node) {
            if (!hasComponentDecorator(node)) {
              return;
            }
            reportStoreComputeds(context, node);
          },
        };
      },
    },

    'component-no-field-assign': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'A component does not assign a class field (this.focused = true). Writable state is a signal, updated with set or update. Assigning a property of something else (this.form.controls.x = ) is outside this rule.',
        },
        schema: [],
        messages: {
          assign:
            'Do not assign this.{{name}}. Keep component state in a signal and update it with set or update.',
        },
      },
      create(context) {
        return {
          AssignmentExpression(node) {
            const classNode = enclosingComponent(node);
            if (!classNode) {
              return;
            }
            const left = node.left;
            if (
              left.type !== 'MemberExpression' ||
              left.computed ||
              left.object.type !== 'ThisExpression' ||
              left.property.type !== 'Identifier'
            ) {
              return;
            }
            context.report({ node, messageId: 'assign', data: { name: left.property.name } });
          },
        };
      },
    },

    'component-thin-handler': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'A component method is one call. That call is a method on an injected *Store (this.store.reload()), output.emit(), or signal/model/linkedSignal set or update. preventDefault() or stopPropagation() may come first. A const of event.target or event.currentTarget and an instanceof guard that only returns may come first. A form gate may be if (this.form().invalid()) { this.markTouched(); return; } before one store call. A method that is only preventDefault() or stopPropagation() is allowed. submit() callbacks, branching, and anything else are not. form() schemas and constructors are not methods, so this rule does not see them. A block-bodied function passed to set, update, emit, or a store call is rejected.',
        },
        schema: [],
        messages: {
          handler:
            'Keep this method to one store call, one output.emit(), or one signal set/update. preventDefault() or stopPropagation() may come first. A file input may bind event.target and return on instanceof. A form method may check invalid(), call markTouched(), and return before one store call. Move other logic to the store.',
        },
      },
      create(context) {
        return {
          'ClassDeclaration, ClassExpression'(node) {
            if (!hasComponentDecorator(node)) {
              return;
            }
            reportThickHandlers(context, node);
          },
        };
      },
    },
  },
};

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').CallExpression} storeCall
 */
function checkSignalStore(context, storeCall) {
  const filename = String(context.filename ?? '').replaceAll('\\', '/');
  if (!filename.endsWith('.store.ts')) {
    context.report({ node: storeCall, messageId: 'file' });
  }

  /** @type {import('estree').Node[]} */
  let features = storeCall.arguments;
  const config = features[0];
  if (config && config.type === 'ObjectExpression') {
    features = features.slice(1);
    checkRootProvider(context, config, filename);
  }

  /** @type {Map<string, import('estree').CallExpression>} */
  const byName = new Map();
  let last = -1;
  for (const feature of features) {
    if (feature.type !== 'CallExpression' || !STORE_FEATURES.includes(calleeName(feature) ?? '')) {
      context.report({ node: feature, messageId: 'feature' });
      continue;
    }
    const name = calleeName(feature);
    const index = STORE_FEATURES.indexOf(name);
    if (byName.has(name)) {
      context.report({ node: feature, messageId: 'repeat' });
    }
    if (index < last) {
      context.report({ node: feature, messageId: 'order' });
    }
    last = index;
    byName.set(name, feature);
  }

  const program = /** @type {import('estree').Program} */ (context.sourceCode.ast);
  const fns = fileFunctions(program);
  const imported = importedNames(program);

  walk(storeCall, (node) => {
    if (node.type !== 'CallExpression') {
      return;
    }
    const name = calleeName(node);
    if (name === 'inject' && !isDefaultParamInject(node)) {
      context.report({ node, messageId: 'inject' });
    }
    if (name === 'getState') {
      context.report({ node, messageId: 'getState' });
    }
    if (name === 'effect' || name === 'toObservable') {
      context.report({ node, messageId: 'effect' });
    }
    if (name === 'signal') {
      context.report({ node, messageId: 'signal' });
    }
    if (isDeferFrom(node) || isTapCatchFrom(node)) {
      context.report({ node, messageId: 'defer' });
    }
    if (name === 'rxMethod' && !isDirectRxMethodConst(node)) {
      context.report({ node, messageId: 'rxMethod' });
    }
    if (name === 'extendResource' && featureOf(node) !== 'withProps') {
      context.report({ node, messageId: 'resource' });
    }
    if (isResourceSnapshot(node) && featureOf(node) === 'withState') {
      context.report({ node, messageId: 'snapshot' });
    }
    const opened = openedDialog(node);
    if (opened && !imported.has(opened.name)) {
      context.report({ node: opened, messageId: 'dialog' });
    }
  });

  const state = byName.get('withState');
  checkStateWrites(
    context,
    storeCall,
    storeParamNames(byName),
    state ? stateKeys(state) : new Map(),
  );

  const props = byName.get('withProps');
  const resources = props ? resourceProps(context, props) : new Set();
  const computed = byName.get('withComputed');
  if (resources.size > 0) {
    if (!computed) {
      context.report({ node: props ?? storeCall, messageId: 'reads' });
    } else {
      checkResourceReads(context, computed, resources, fns);
    }
  }

  const methods = byName.get('withMethods');
  const rxMethods = methods ? checkMethods(context, methods) : new Set();
  const hooks = byName.get('withHooks');
  if (hooks) {
    checkHooks(context, hooks, rxMethods);
  }
}

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').ObjectExpression} config
 * @param {string} filename
 */
function checkRootProvider(context, config, filename) {
  for (const prop of config.properties) {
    if (prop.type !== 'Property' || propertyName(prop) !== 'providedIn') {
      continue;
    }
    const root = prop.value.type === 'Literal' && prop.value.value === 'root';
    const inCore = filename.includes('/src/app/core/');
    if (!root || !inCore) {
      context.report({ node: prop, messageId: 'root' });
    }
  }
}

/** @param {import('estree').CallExpression} node */
function isDeferFrom(node) {
  if (calleeName(node) !== 'defer') {
    return false;
  }
  const factory = node.arguments[0];
  if (
    !factory ||
    (factory.type !== 'ArrowFunctionExpression' && factory.type !== 'FunctionExpression')
  ) {
    return false;
  }
  const body = factory.body;
  if (body.type === 'CallExpression') {
    return calleeName(body) === 'from';
  }
  if (body.type === 'BlockStatement') {
    return body.body.some(
      (stmt) =>
        stmt.type === 'ReturnStatement' &&
        stmt.argument?.type === 'CallExpression' &&
        calleeName(stmt.argument) === 'from',
    );
  }
  return false;
}

/** @param {import('estree').CallExpression} node */
function isTapCatchFrom(node) {
  if (
    node.callee.type !== 'MemberExpression' ||
    node.callee.computed ||
    node.callee.property.type !== 'Identifier' ||
    node.callee.property.name !== 'pipe' ||
    calleeName(node.callee.object) !== 'from' ||
    node.arguments.length === 0
  ) {
    return false;
  }
  return node.arguments.every((argument) => {
    const name = calleeName(argument);
    return name === 'tap' || name === 'catchError';
  });
}

/** @param {import('estree').CallExpression} node */
function isDirectRxMethodConst(node) {
  const declarator = node.parent;
  if (!declarator || declarator.type !== 'VariableDeclarator' || declarator.init !== node) {
    return false;
  }
  const declaration = declarator.parent;
  if (!declaration || declaration.type !== 'VariableDeclaration' || declaration.kind !== 'const') {
    return false;
  }
  const block = declaration.parent;
  const fn = block?.parent;
  return (
    block?.type === 'BlockStatement' &&
    (fn?.type === 'ArrowFunctionExpression' || fn?.type === 'FunctionExpression') &&
    fn.parent?.type === 'CallExpression' &&
    calleeName(fn.parent) === 'withMethods' &&
    fn.parent.arguments[0] === fn
  );
}

/**
 * @param {import('estree').CallExpression} node
 * @returns {import('estree').Identifier | null}
 */
function openedDialog(node) {
  if (calleeName(node) !== 'open' || node.arguments.length === 0) {
    return null;
  }
  const component = node.arguments[0];
  if (component.type !== 'Identifier' || !/^[A-Z]/.test(component.name)) {
    return null;
  }
  return component;
}

/**
 * @param {import('estree').CallExpression} feature
 * @returns {Map<string, import('estree').Node>}
 */
function stateKeys(feature) {
  /** @type {Map<string, import('estree').Node>} */
  const keys = new Map();
  const arg = feature.arguments[0];
  if (!arg) {
    return keys;
  }
  const object =
    arg.type === 'ObjectExpression'
      ? arg
      : arg.type === 'ArrowFunctionExpression' || arg.type === 'FunctionExpression'
        ? returnedObject(arg.body)
        : null;
  if (!object) {
    return keys;
  }
  for (const prop of object.properties) {
    if (prop.type === 'Property') {
      const name = propertyName(prop);
      if (name) {
        keys.set(name, prop.value);
      }
    }
  }
  return keys;
}

/** @param {ReadonlyMap<string, import('estree').CallExpression>} features */
function storeParamNames(features) {
  /** @type {Set<string>} */
  const names = new Set();
  for (const feature of features.values()) {
    const callback = featureCallback(feature);
    const name = callback ? paramIdentifier(callback.params[0]) : null;
    if (name) {
      names.add(name);
    }
  }
  return names;
}

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').CallExpression} storeCall
 * @param {ReadonlySet<string>} storeNames
 * @param {ReadonlyMap<string, import('estree').Node>} shape
 */
function checkStateWrites(context, storeCall, storeNames, shape) {
  walk(storeCall, (node) => {
    if (node.type !== 'CallExpression') {
      return;
    }
    if (node.callee.type === 'MemberExpression' && !node.callee.computed) {
      const called = node.callee.property.type === 'Identifier' ? node.callee.property.name : null;
      const object = node.callee.object;
      if (
        (called === 'set' || called === 'update') &&
        object.type === 'MemberExpression' &&
        !object.computed &&
        object.object.type === 'Identifier' &&
        storeNames.has(object.object.name) &&
        object.property.type === 'Identifier' &&
        shape.has(object.property.name)
      ) {
        context.report({ node, messageId: 'patch' });
      }
    }
    if (
      node.parent?.type === 'MemberExpression' &&
      node.parent.object === node &&
      !node.parent.computed &&
      node.callee.type === 'MemberExpression' &&
      !node.callee.computed &&
      node.callee.object.type === 'Identifier' &&
      storeNames.has(node.callee.object.name) &&
      node.callee.property.type === 'Identifier' &&
      shape.get(node.callee.property.name)?.type === 'ObjectExpression' &&
      node.parent.property.type === 'Identifier'
    ) {
      context.report({
        node: node.parent,
        messageId: 'deep',
        data: { name: node.callee.property.name, child: node.parent.property.name },
      });
    }
    if (calleeName(node) === 'patchState') {
      for (const argument of node.arguments) {
        walk(argument, (child) => {
          if (child.type === 'Property' && isResourceSnapshot(child.value)) {
            context.report({ node: child, messageId: 'snapshot' });
          }
        });
      }
    }
  });
}

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').CallExpression} feature
 */
function resourceProps(context, feature) {
  /** @type {Set<string>} */
  const locals = new Set();
  /** @type {Set<string>} */
  const returned = new Set();
  const callback = featureCallback(feature);
  if (!callback) {
    context.report({ node: feature, messageId: 'callback', data: { feature: 'withProps' } });
    return returned;
  }
  walk(callback, (node) => {
    if (
      node.type === 'VariableDeclarator' &&
      node.id.type === 'Identifier' &&
      isExtendResourceCall(node.init)
    ) {
      locals.add(node.id.name);
    }
    if (node.type !== 'Property' || node.parent?.type !== 'ObjectExpression') {
      return;
    }
    const name = propertyName(node);
    if (!name) {
      return;
    }
    const holdsResource =
      isExtendResourceCall(node.value) ||
      (node.value.type === 'Identifier' && locals.has(node.value.name));
    if (!holdsResource) {
      return;
    }
    returned.add(name);
    if (!name.startsWith('_')) {
      context.report({ node, messageId: 'resource' });
    }
  });
  return returned;
}

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').CallExpression} feature
 * @param {ReadonlySet<string>} resources
 * @param {ReadonlyMap<string, import('estree').FunctionDeclaration>} fns
 */
function checkResourceReads(context, feature, resources, fns) {
  const callback = featureCallback(feature);
  if (!callback) {
    context.report({ node: feature, messageId: 'callback', data: { feature: 'withComputed' } });
    return;
  }
  const storeName = paramIdentifier(callback.params[0]);
  /** @type {Map<string, Set<string>>} */
  const reads = new Map([...resources].map((name) => [name, new Set()]));
  if (storeName) {
    collectReads(callback.body, storeName, resources, fns, new Map(), reads, []);
  }
  for (const [name, methods] of reads) {
    if (
      !methods.has('isLoading') ||
      !methods.has('error') ||
      (!methods.has('value') && !methods.has('hasValue'))
    ) {
      context.report({
        node: feature,
        messageId: 'reads',
        data: { name },
      });
    }
  }
}

/**
 * @param {import('estree').Node} node
 * @param {string} storeName
 * @param {ReadonlySet<string>} resources
 * @param {ReadonlyMap<string, import('estree').FunctionDeclaration>} fns
 * @param {ReadonlyMap<string, string>} paramToProp
 * @param {Map<string, Set<string>>} reads
 * @param {readonly string[]} stack
 */
function collectReads(node, storeName, resources, fns, paramToProp, reads, stack) {
  walk(node, (child) => {
    if (
      child.type === 'CallExpression' &&
      child.callee.type === 'MemberExpression' &&
      !child.callee.computed
    ) {
      const method =
        child.callee.property.type === 'Identifier' ? child.callee.property.name : null;
      const prop = method
        ? resourcePropOf(child.callee.object, storeName, resources, paramToProp)
        : null;
      if (prop && method && RESOURCE_READS.has(method)) {
        reads.get(prop)?.add(method);
      }
    }
    if (
      child.type !== 'CallExpression' ||
      child.callee.type !== 'Identifier' ||
      stack.includes(child.callee.name)
    ) {
      return;
    }
    const fn = fns.get(child.callee.name);
    if (!fn || stack.length > 4) {
      return;
    }
    /** @type {Map<string, string>} */
    const bindings = new Map();
    fn.params.forEach((param, index) => {
      const paramName = paramIdentifier(param);
      const argument = child.arguments[index];
      const prop =
        paramName && argument ? resourcePropOf(argument, storeName, resources, paramToProp) : null;
      if (paramName && prop) {
        bindings.set(paramName, prop);
      }
    });
    if (bindings.size === 0) {
      return;
    }
    collectReads(fn.body, storeName, resources, fns, bindings, reads, [
      ...stack,
      child.callee.name,
    ]);
  });
}

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').CallExpression} feature
 * @returns {Set<string>}
 */
function checkMethods(context, feature) {
  /** @type {Set<string>} */
  const rxMethods = new Set();
  const callback = featureCallback(feature);
  if (!callback || callback.body.type !== 'BlockStatement') {
    context.report({ node: feature, messageId: 'methods' });
    return rxMethods;
  }
  const body = callback.body.body;
  const returned = body.at(-1);
  if (
    !returned ||
    returned.type !== 'ReturnStatement' ||
    !returned.argument ||
    returned.argument.type !== 'ObjectExpression' ||
    body.filter((stmt) => stmt.type === 'ReturnStatement').length !== 1 ||
    returned.argument.properties.some(
      (prop) => prop.type !== 'Property' || !prop.shorthand || prop.key.type !== 'Identifier',
    )
  ) {
    context.report({ node: returned ?? feature, messageId: 'methods' });
    return rxMethods;
  }

  /** @type {Map<string, import('estree').Node | null>} */
  const consts = new Map();
  for (const stmt of body) {
    if (stmt.type === 'FunctionDeclaration') {
      context.report({ node: stmt, messageId: 'methods' });
    }
    if (stmt.type !== 'VariableDeclaration' || stmt.kind !== 'const') {
      continue;
    }
    for (const declarator of stmt.declarations) {
      if (declarator.id.type === 'Identifier') {
        consts.set(declarator.id.name, declarator.init);
      }
    }
  }

  /** @type {Set<string>} */
  const publicNames = new Set();
  for (const prop of returned.argument.properties) {
    if (prop.type !== 'Property' || prop.key.type !== 'Identifier') {
      continue;
    }
    const name = prop.key.name;
    publicNames.add(name);
    const init = consts.get(name);
    if (!consts.has(name)) {
      context.report({ node: prop, messageId: 'methods' });
      continue;
    }
    if (name.startsWith('_') && !isRxMethodCall(init)) {
      context.report({ node: prop, messageId: 'private' });
    }
    if (isRxMethodCall(init)) {
      rxMethods.add(name);
    }
  }

  const storeName = paramIdentifier(callback.params[0]);
  walk(callback, (node) => {
    if (!storeName || node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') {
      return;
    }
    const callee = node.callee;
    if (
      callee.computed ||
      callee.object.type !== 'Identifier' ||
      callee.object.name !== storeName ||
      callee.property.type !== 'Identifier' ||
      !publicNames.has(callee.property.name)
    ) {
      return;
    }
    context.report({ node, messageId: 'sibling', data: { name: callee.property.name } });
  });

  walk(callback, (node) => {
    const asyncFn =
      (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') && node.async
        ? node
        : null;
    if (!asyncFn) {
      return;
    }
    walk(asyncFn.body, (child) => {
      if (child.type === 'CallExpression' && REACTIVE_OPERATORS.has(calleeName(child) ?? '')) {
        context.report({ node: child, messageId: 'reactive' });
      }
    });
  });

  return rxMethods;
}

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').CallExpression} feature
 * @param {ReadonlySet<string>} rxMethods
 */
function checkHooks(context, feature, rxMethods) {
  const hooks = feature.arguments[0];
  if (!hooks || hooks.type !== 'ObjectExpression') {
    context.report({ node: feature, messageId: 'hooks' });
    return;
  }
  for (const prop of hooks.properties) {
    if (prop.type !== 'Property' || propertyName(prop) !== 'onInit') {
      continue;
    }
    const fn = prop.value;
    if (
      (fn.type !== 'FunctionExpression' && fn.type !== 'ArrowFunctionExpression') ||
      fn.body.type !== 'BlockStatement'
    ) {
      context.report({ node: prop, messageId: 'hooks' });
      continue;
    }
    const storeName = paramIdentifier(fn.params[0]);
    for (const stmt of fn.body.body) {
      const call = stmt.type === 'ExpressionStatement' ? stmt.expression : null;
      const callee = call && call.type === 'CallExpression' ? call.callee : null;
      const method =
        callee &&
        callee.type === 'MemberExpression' &&
        !callee.computed &&
        callee.property.type === 'Identifier'
          ? callee.property.name
          : null;
      const wired =
        !!storeName &&
        !!method &&
        rxMethods.has(method) &&
        callee?.type === 'MemberExpression' &&
        callee.object.type === 'Identifier' &&
        callee.object.name === storeName &&
        call?.type === 'CallExpression' &&
        call.arguments.length > 0 &&
        call.arguments.every(
          (argument) =>
            argument.type === 'MemberExpression' &&
            !argument.computed &&
            argument.object.type === 'Identifier' &&
            argument.object.name === storeName,
        );
      if (!wired) {
        context.report({ node: stmt, messageId: 'hooks' });
      }
    }
  }
}

/**
 * @param {import('estree').Node} classNode
 * @returns {boolean}
 */
function hasComponentDecorator(classNode) {
  const decorators =
    /** @type {{ expression: import('estree').Node }[] | undefined} */ (
      /** @type {unknown} */ (classNode).decorators
    ) ?? [];
  return decorators.some((decorator) => {
    const expression = decorator.expression;
    if (expression.type === 'Identifier') {
      return expression.name === 'Component';
    }
    return calleeName(expression) === 'Component';
  });
}

/**
 * @param {import('estree').Node} node
 * @returns {import('estree').Node | null}
 */
function enclosingComponent(node) {
  let current = node.parent;
  while (current) {
    if (
      (current.type === 'ClassDeclaration' || current.type === 'ClassExpression') &&
      hasComponentDecorator(current)
    ) {
      return current;
    }
    current = current.parent;
  }
  return null;
}

/**
 * @param {import('estree').Node} classNode
 * @returns {import('estree').Node[]}
 */
function classElements(classNode) {
  const body = /** @type {{ body?: { body?: import('estree').Node[] } }} */ (classNode).body;
  return body?.body ?? [];
}

/**
 * @param {import('estree').Node} node
 * @returns {string | null}
 */
function storeInjectName(node) {
  if (node.type !== 'CallExpression' || calleeName(node) !== 'inject') {
    return null;
  }
  const injected = node.arguments[0];
  if (injected && injected.type === 'Identifier' && injected.name.endsWith('Store')) {
    return injected.name;
  }
  return null;
}

/**
 * `signal()`, `model()`, `model.required()`, `linkedSignal()`, `output()`, `output.required()`.
 * @param {import('estree').Node} node
 * @returns {'writable' | 'output' | null}
 */
function signalFieldKind(node) {
  if (node.type !== 'CallExpression') {
    return null;
  }
  const name = calleeName(node);
  if (name === 'signal' || name === 'linkedSignal' || name === 'model') {
    return 'writable';
  }
  if (name === 'output') {
    return 'output';
  }
  const callee = node.callee;
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'required'
  ) {
    if (callee.object.name === 'model') {
      return 'writable';
    }
    if (callee.object.name === 'output') {
      return 'output';
    }
  }
  return null;
}

/**
 * True when `node` is `this.<storeField>` or a member/call chain starting there.
 * @param {import('estree').Node} node
 * @param {ReadonlySet<string>} stores
 */
function rootedOnStore(node, stores) {
  if (node.type === 'ChainExpression') {
    return rootedOnStore(node.expression, stores);
  }
  if (node.type === 'CallExpression') {
    return rootedOnStore(node.callee, stores);
  }
  if (node.type !== 'MemberExpression' || node.computed || node.property.type !== 'Identifier') {
    return false;
  }
  if (node.object.type === 'ThisExpression') {
    return stores.has(node.property.name);
  }
  return rootedOnStore(node.object, stores);
}

/**
 * @param {import('estree').Node} classNode
 */
function componentFieldSets(classNode) {
  /** @type {Set<string>} */
  const stores = new Set();
  /** @type {Set<string>} */
  const aliases = new Set();
  /** @type {Set<string>} */
  const outputs = new Set();
  /** @type {Set<string>} */
  const writables = new Set();
  for (const element of classElements(classNode)) {
    if (element.type !== 'PropertyDefinition' || element.static || !element.value) {
      continue;
    }
    const name = propertyName(element);
    if (!name) {
      continue;
    }
    if (storeInjectName(element.value)) {
      stores.add(name);
    }
    const kind = signalFieldKind(element.value);
    if (kind === 'output') {
      outputs.add(name);
    }
    if (kind === 'writable') {
      writables.add(name);
    }
  }
  for (const element of classElements(classNode)) {
    if (element.type !== 'PropertyDefinition' || element.static || !element.value) {
      continue;
    }
    const name = propertyName(element);
    if (!name || stores.has(name)) {
      continue;
    }
    if (rootedOnStore(element.value, stores)) {
      aliases.add(name);
    }
  }
  return { stores, aliases, outputs, writables };
}

/**
 * @param {import('estree').Node} fn
 * @param {ReadonlySet<string>} backed
 * @returns {string | null}
 */
function firstBackedRead(fn, backed) {
  /** @type {string | null} */
  let found = null;
  walk(fn, (node) => {
    if (found || node.type !== 'MemberExpression' || node.computed) {
      return;
    }
    if (node.object.type !== 'ThisExpression' || node.property.type !== 'Identifier') {
      return;
    }
    if (backed.has(node.property.name)) {
      found = node.property.name;
    }
  });
  return found;
}

/**
 * @param {import('estree').Node} element
 * @returns {import('estree').Node | null}
 */
function computedCallback(element) {
  if (element.type !== 'PropertyDefinition' || element.static || !element.value) {
    return null;
  }
  if (element.value.type !== 'CallExpression' || calleeName(element.value) !== 'computed') {
    return null;
  }
  const callback = element.value.arguments[0];
  if (
    !callback ||
    (callback.type !== 'ArrowFunctionExpression' && callback.type !== 'FunctionExpression')
  ) {
    return null;
  }
  return callback;
}

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').Node} classNode
 */
function reportStoreComputeds(context, classNode) {
  const { stores, aliases } = componentFieldSets(classNode);
  /** @type {Set<string>} */
  const backed = new Set([...stores, ...aliases]);
  /** @type {{ element: import('estree').Node, callback: import('estree').Node, name: string }[]} */
  const computeds = [];
  for (const element of classElements(classNode)) {
    const callback = computedCallback(element);
    const name = propertyName(element);
    if (callback && name) {
      computeds.push({ element, callback, name });
    }
  }
  /** @type {Set<string>} */
  const reported = new Set();
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const computed of computeds) {
      if (reported.has(computed.name)) {
        continue;
      }
      const read = firstBackedRead(computed.callback, backed);
      if (!read) {
        continue;
      }
      reported.add(computed.name);
      backed.add(computed.name);
      progressed = true;
      context.report({
        node: computed.element,
        messageId: 'derived',
        data: { name: read },
      });
    }
  }
}

/**
 * @param {import('estree').Node | null | undefined} expression
 * @returns {import('estree').Node | null | undefined}
 */
function peelExpression(expression) {
  let current = expression;
  while (current) {
    if (current.type === 'ChainExpression') {
      current = current.expression;
      continue;
    }
    if (current.type === 'AwaitExpression') {
      current = current.argument;
      continue;
    }
    if (current.type === 'UnaryExpression' && current.operator === 'void') {
      current = current.argument;
      continue;
    }
    break;
  }
  return current;
}

/**
 * @param {import('estree').Node} call
 * @returns {boolean}
 */
function callHidesBlock(call) {
  if (call.type !== 'CallExpression') {
    return false;
  }
  return call.arguments.some((argument) => {
    if (argument.type !== 'ArrowFunctionExpression' && argument.type !== 'FunctionExpression') {
      return false;
    }
    return argument.body.type === 'BlockStatement';
  });
}

/**
 * @param {import('estree').Node | null | undefined} expression
 * @param {{ stores: ReadonlySet<string>, outputs: ReadonlySet<string>, writables: ReadonlySet<string> }} fields
 */
function isAllowedCall(expression, fields) {
  const call = peelExpression(expression);
  if (!call || call.type !== 'CallExpression' || callHidesBlock(call)) {
    return false;
  }
  const callee = call.callee;
  if (
    callee.type !== 'MemberExpression' ||
    callee.computed ||
    callee.property.type !== 'Identifier'
  ) {
    return false;
  }
  const method = callee.property.name;
  const object = callee.object;
  if (
    object.type !== 'MemberExpression' ||
    object.computed ||
    object.object.type !== 'ThisExpression'
  ) {
    return false;
  }
  if (object.property.type !== 'Identifier') {
    return false;
  }
  const field = object.property.name;
  if (fields.stores.has(field)) {
    return true;
  }
  if (method === 'emit' && fields.outputs.has(field)) {
    return true;
  }
  return (method === 'set' || method === 'update') && fields.writables.has(field);
}

/**
 * @param {import('estree').Node} statement
 */
function isPreventCall(statement) {
  if (statement.type !== 'ExpressionStatement') {
    return false;
  }
  const call = peelExpression(statement.expression);
  if (!call || call.type !== 'CallExpression') {
    return false;
  }
  const name = calleeName(call);
  return name === 'preventDefault' || name === 'stopPropagation';
}

/**
 * @param {import('estree').Node} statement
 */
function isEventTargetConst(statement) {
  if (statement.type !== 'VariableDeclaration' || statement.declarations.length !== 1) {
    return false;
  }
  const declarator = statement.declarations[0];
  if (!declarator || declarator.id.type !== 'Identifier' || !declarator.init) {
    return false;
  }
  const init = peelExpression(declarator.init);
  if (
    !init ||
    init.type !== 'MemberExpression' ||
    init.computed ||
    init.property.type !== 'Identifier'
  ) {
    return false;
  }
  return init.property.name === 'target' || init.property.name === 'currentTarget';
}

/**
 * @param {import('estree').Node} node
 */
function containsInstanceof(node) {
  let found = false;
  walk(node, (child) => {
    if (child.type === 'BinaryExpression' && child.operator === 'instanceof') {
      found = true;
    }
  });
  return found;
}

/**
 * @param {import('estree').Node} statement
 */
function isBareReturn(statement) {
  if (statement.type === 'ReturnStatement') {
    return statement.argument == null;
  }
  if (statement.type !== 'BlockStatement' || statement.body.length === 0) {
    return false;
  }
  return statement.body.every(
    (child) => child.type === 'ReturnStatement' && child.argument == null,
  );
}

/**
 * @param {import('estree').Node} statement
 */
function isInstanceofGuard(statement) {
  if (statement.type !== 'IfStatement' || statement.alternate) {
    return false;
  }
  return containsInstanceof(statement.test) && isBareReturn(statement.consequent);
}

/**
 * @param {import('estree').Node} node
 */
function isInvalidCall(node) {
  if (
    node.type !== 'CallExpression' ||
    node.callee.type !== 'MemberExpression' ||
    node.callee.computed ||
    node.callee.property.type !== 'Identifier' ||
    node.callee.property.name !== 'invalid'
  ) {
    return false;
  }
  const object = node.callee.object;
  return (
    object.type === 'CallExpression' &&
    object.callee.type === 'MemberExpression' &&
    !object.callee.computed &&
    object.callee.object.type === 'ThisExpression'
  );
}

/**
 * @param {import('estree').Node | null | undefined} expression
 */
function isZeroArgThisCall(expression) {
  const call = peelExpression(expression);
  if (!call || call.type !== 'CallExpression' || call.arguments.length !== 0) {
    return false;
  }
  const callee = call.callee;
  return (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'ThisExpression' &&
    callee.property.type === 'Identifier'
  );
}

/**
 * @param {import('estree').Node} statement
 */
function isFormGate(statement) {
  if (statement.type !== 'IfStatement' || statement.alternate || !isInvalidCall(statement.test)) {
    return false;
  }
  const body =
    statement.consequent.type === 'BlockStatement'
      ? statement.consequent.body
      : statement.consequent.type === 'ReturnStatement'
        ? [statement.consequent]
        : null;
  if (!body || body.length === 0 || !body.some((child) => child.type === 'ReturnStatement')) {
    return false;
  }
  return body.every(
    (child) =>
      (child.type === 'ReturnStatement' && child.argument == null) ||
      (child.type === 'ExpressionStatement' && isZeroArgThisCall(child.expression)),
  );
}

/**
 * @param {import('estree').Node} statement
 * @param {{ stores: ReadonlySet<string>, outputs: ReadonlySet<string>, writables: ReadonlySet<string> }} fields
 */
function isAllowedCallStatement(statement, fields) {
  if (statement.type === 'ReturnStatement') {
    return statement.argument != null && isAllowedCall(statement.argument, fields);
  }
  if (statement.type !== 'ExpressionStatement') {
    return false;
  }
  return isAllowedCall(statement.expression, fields);
}

/**
 * @param {import('estree').Node[]} statements
 * @param {{ stores: ReadonlySet<string>, outputs: ReadonlySet<string>, writables: ReadonlySet<string> }} fields
 */
function isThinHandler(statements, fields) {
  if (statements.length === 0) {
    return false;
  }
  let index = 0;
  while (index < statements.length && isPreventCall(statements[index])) {
    index += 1;
  }
  while (index < statements.length && isEventTargetConst(statements[index])) {
    index += 1;
  }
  while (index < statements.length && isInstanceofGuard(statements[index])) {
    index += 1;
  }
  if (index < statements.length && isFormGate(statements[index])) {
    index += 1;
  }
  if (index === statements.length) {
    return statements.every(isPreventCall);
  }
  return index === statements.length - 1 && isAllowedCallStatement(statements[index], fields);
}

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').Node} classNode
 */
function reportThickHandlers(context, classNode) {
  const fields = componentFieldSets(classNode);
  for (const element of classElements(classNode)) {
    if (element.type !== 'MethodDefinition' || element.static || element.kind === 'constructor') {
      continue;
    }
    const fn = element.value;
    if (
      !fn ||
      (fn.type !== 'FunctionExpression' && fn.type !== 'ArrowFunctionExpression') ||
      !fn.body ||
      fn.body.type !== 'BlockStatement'
    ) {
      continue;
    }
    if (!isThinHandler(fn.body.body, fields)) {
      context.report({ node: element, messageId: 'handler' });
    }
  }
}
