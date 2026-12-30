
/**
 * Thin-component rules: import allowlist, class shape, and size backstops.
 * @typedef {import('estree').Node} Node
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const FILE_MAX_LINES = 200;
const TEMPLATE_MAX_LINES = 80;

const SIGNAL_FACTORIES = new Set([
  'input',
  'output',
  'model',
  'viewChild',
  'contentChild',
  'signal',
  'linkedSignal',
  'computed',
  'form',
]);

const ALLOWED_INJECT = new Set(['ElementRef', 'MAT_DIALOG_DATA', 'DestroyRef']);

const WRITE_METHODS = new Set(['set', 'update', 'emit']);

/** @param {Node & { key?: Node }} node */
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

/** @param {Node | null | undefined} node */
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

/** @param {unknown} value */
function isNode(value) {
  return (
    typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
  );
}

/** @param {Node} node @param {(node: Node) => void} visit */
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

/** @param {Node} classNode */
function hasComponentDecorator(classNode) {
  const decorators =
    /** @type {{ expression: Node }[] | undefined} */ (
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

/** @param {Node} classNode */
function componentDecorator(classNode) {
  const decorators =
    /** @type {{ expression: Node }[] | undefined} */ (
      /** @type {unknown} */ (classNode).decorators
    ) ?? [];
  return (
    decorators.find((decorator) => {
      const expression = decorator.expression;
      if (expression.type === 'Identifier') {
        return expression.name === 'Component';
      }
      return calleeName(expression) === 'Component';
    }) ?? null
  );
}

/** @param {Node} classNode */
function classElements(classNode) {
  const body = /** @type {{ body?: { body?: Node[] } }} */ (classNode).body;
  return body?.body ?? [];
}

/** @param {string} fromFile @param {string} source */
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

/** @param {string} filePath */
function fileHasComponent(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8').includes('@Component');
  } catch {
    return false;
  }
}

/** @param {string} filePath */
function isAllowedAppImport(filePath) {
  const normalized = filePath.replaceAll('\\', '/');
  if (normalized.endsWith('.store.ts')) {
    return true;
  }
  if (normalized.endsWith('/utils.ts')) {
    return true;
  }
  if (normalized.endsWith('.schema.ts')) {
    return true;
  }
  if (normalized.includes('/core/models/')) {
    return true;
  }
  return fileHasComponent(filePath);
}

/** @param {Node | null | undefined} node */
function factoryName(node) {
  if (!node || node.type !== 'CallExpression') {
    return null;
  }
  const direct = calleeName(node);
  if (direct && SIGNAL_FACTORIES.has(direct)) {
    return direct;
  }
  const callee = node.callee;
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    SIGNAL_FACTORIES.has(callee.object.name) &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'required'
  ) {
    return callee.object.name;
  }
  return null;
}

/** @param {Node} node */
function injectTarget(node) {
  if (node.type !== 'CallExpression' || calleeName(node) !== 'inject') {
    return null;
  }
  const injected = node.arguments[0];
  if (!injected) {
    return null;
  }
  if (injected.type === 'Identifier') {
    return injected.name;
  }
  if (
    injected.type === 'TSInstantiationExpression' &&
    injected.expression.type === 'Identifier'
  ) {
    return injected.expression.name;
  }
  return null;
}

/** @param {string | null} name */
function isAllowedInject(name) {
  return !!name && (name.endsWith('Store') || ALLOWED_INJECT.has(name));
}

/**
 * @param {Node} node
 * @param {ReadonlySet<string>} roots
 */
function rootedOn(node, roots) {
  if (node.type === 'ChainExpression') {
    return rootedOn(node.expression, roots);
  }
  if (node.type === 'CallExpression') {
    return rootedOn(node.callee, roots);
  }
  if (node.type !== 'MemberExpression' || node.computed || node.property.type !== 'Identifier') {
    return false;
  }
  if (node.object.type === 'ThisExpression') {
    return roots.has(node.property.name);
  }
  return rootedOn(node.object, roots);
}

/** @param {Node} classNode */
function collectFields(classNode) {
  /** @type {Set<string>} */
  const stores = new Set();
  /** @type {Set<string>} */
  const dialogs = new Set();
  /** @type {Set<string>} */
  const locals = new Set();
  /** @type {Set<string>} */
  const outputs = new Set();
  /** @type {Set<string>} */
  const writables = new Set();
  /** @type {Set<string>} */
  const computeds = new Set();
  /** @type {Map<string, Node>} */
  const computedNodes = new Map();

  for (const element of classElements(classNode)) {
    if (element.type !== 'PropertyDefinition' || element.static || !element.value) {
      continue;
    }
    const name = propertyName(element);
    if (!name) {
      continue;
    }
    const injected = injectTarget(element.value);
    if (injected?.endsWith('Store')) {
      stores.add(name);
      continue;
    }
    if (injected === 'MAT_DIALOG_DATA') {
      dialogs.add(name);
      continue;
    }
    if (injected === 'ElementRef' || injected === 'DestroyRef') {
      locals.add(name);
      continue;
    }
    const factory = factoryName(element.value);
    if (factory === 'output') {
      outputs.add(name);
      locals.add(name);
      continue;
    }
    if (factory === 'computed') {
      computeds.add(name);
      computedNodes.set(name, element);
      continue;
    }
    if (factory) {
      locals.add(name);
      if (factory === 'signal' || factory === 'linkedSignal' || factory === 'model') {
        writables.add(name);
      }
    }
  }

  for (const element of classElements(classNode)) {
    if (element.type !== 'PropertyDefinition' || element.static || !element.value) {
      continue;
    }
    const name = propertyName(element);
    if (!name || stores.has(name) || dialogs.has(name) || locals.has(name)) {
      continue;
    }
    if (rootedOn(element.value, dialogs)) {
      locals.add(name);
    }
  }

  return { stores, dialogs, locals, outputs, writables, computeds, computedNodes };
}

/**
 * @param {Node} fn
 * @param {ReadonlySet<string>} allowed
 * @param {ReadonlySet<string>} stores
 */
function illegalThisRead(fn, allowed, stores) {
  /** @type {string | null} */
  let found = null;
  walk(fn, (node) => {
    if (found || node.type !== 'MemberExpression' || node.computed) {
      return;
    }
    if (node.object.type !== 'ThisExpression' || node.property.type !== 'Identifier') {
      return;
    }
    const name = node.property.name;
    if (stores.has(name) || !allowed.has(name)) {
      found = name;
    }
  });
  return found;
}

/** @param {Node | null | undefined} expression */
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
    if (current.type === 'TSNonNullExpression' || current.type === 'TSAsExpression') {
      current = current.expression;
      continue;
    }
    break;
  }
  return current;
}

/** @param {Node} call */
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
 * @param {Node | null | undefined} expression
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
    object.object.type !== 'ThisExpression' ||
    object.property.type !== 'Identifier'
  ) {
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

/** @param {Node} statement */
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

/** @param {Node} statement */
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

/** @param {Node} node */
function containsInstanceof(node) {
  let found = false;
  walk(node, (child) => {
    if (child.type === 'BinaryExpression' && child.operator === 'instanceof') {
      found = true;
    }
  });
  return found;
}

/** @param {Node} statement */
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

/** @param {Node} statement */
function isInstanceofGuard(statement) {
  if (statement.type !== 'IfStatement' || statement.alternate) {
    return false;
  }
  return containsInstanceof(statement.test) && isBareReturn(statement.consequent);
}

/** @param {Node} node */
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

/** @param {Node | null | undefined} expression */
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

/** @param {Node} statement */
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
 * @param {Node} statement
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
 * submit(this.form, () => this.store.x() | this.output.emit() | this.local.set())
 * @param {Node} statement
 * @param {{ stores: ReadonlySet<string>, outputs: ReadonlySet<string>, writables: ReadonlySet<string> }} fields
 */
function isSubmitStatement(statement, fields) {
  const expression =
    statement.type === 'ExpressionStatement'
      ? statement.expression
      : statement.type === 'ReturnStatement'
        ? statement.argument
        : null;
  const call = peelExpression(expression);
  if (!call || call.type !== 'CallExpression' || calleeName(call) !== 'submit') {
    return false;
  }
  const formArg = call.arguments[0];
  if (
    !formArg ||
    formArg.type !== 'MemberExpression' ||
    formArg.computed ||
    formArg.object.type !== 'ThisExpression'
  ) {
    return false;
  }
  const action = call.arguments[1];
  if (!action || (action.type !== 'ArrowFunctionExpression' && action.type !== 'FunctionExpression')) {
    return false;
  }
  if (action.body.type !== 'BlockStatement') {
    return isAllowedCall(action.body, fields);
  }
  const statements = action.body.body.filter((stmt) => stmt.type !== 'EmptyStatement');
  if (statements.length === 0) {
    return false;
  }
  let sawAction = false;
  for (const stmt of statements) {
    if (stmt.type === 'VariableDeclaration') {
      continue;
    }
    if (stmt.type === 'IfStatement' && !stmt.alternate && isSubmitGuard(stmt.consequent)) {
      continue;
    }
    if (stmt.type === 'ReturnStatement') {
      if (stmt.argument == null) {
        continue;
      }
      const peeled = peelExpression(stmt.argument);
      if (peeled && (peeled.type === 'Literal' || peeled.type === 'Identifier')) {
        continue;
      }
      if (
        peeled &&
        peeled.type === 'CallExpression' &&
        peeled.callee.type === 'MemberExpression' &&
        !peeled.callee.computed &&
        peeled.callee.object.type === 'Identifier' &&
        peeled.callee.object.name === 'Promise'
      ) {
        continue;
      }
      if (isAllowedCall(stmt.argument, fields)) {
        sawAction = true;
        continue;
      }
      return false;
    }
    if (isAllowedCallStatement(stmt, fields)) {
      sawAction = true;
      continue;
    }
    return false;
  }
  return sawAction;
}

/**
 * const id = this.store.pick(event);
 * if (id !== null) { this.partPicked.emit(id); }
 * @param {Node[]} statements
 * @param {{ stores: ReadonlySet<string>, outputs: ReadonlySet<string>, writables: ReadonlySet<string> }} fields
 */
function isPickEmit(statements, fields) {
  if (statements.length !== 2) {
    return false;
  }
  const first = statements[0];
  const second = statements[1];
  if (first.type !== 'VariableDeclaration' || first.declarations.length !== 1) {
    return false;
  }
  const declarator = first.declarations[0];
  if (!declarator || declarator.id.type !== 'Identifier' || !declarator.init) {
    return false;
  }
  if (!isAllowedCall(declarator.init, fields)) {
    return false;
  }
  if (second.type !== 'IfStatement' || second.alternate) {
    return false;
  }
  const test = second.test;
  if (
    test.type !== 'BinaryExpression' ||
    (test.operator !== '!==' && test.operator !== '!=') ||
    test.left.type !== 'Identifier' ||
    test.left.name !== declarator.id.name ||
    test.right.type !== 'Literal' ||
    test.right.value !== null
  ) {
    return false;
  }
  const body =
    second.consequent.type === 'BlockStatement' ? second.consequent.body : [second.consequent];
  return body.length === 1 && isAllowedCallStatement(body[0], fields);
}

/**
 * @param {Node[]} statements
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
  const rest = statements.slice(index);
  if (rest.length === 0) {
    return statements.every(isPreventCall);
  }
  if (isPickEmit(rest, fields)) {
    return true;
  }
  return rest.length === 1 && (isAllowedCallStatement(rest[0], fields) || isSubmitStatement(rest[0], fields));
}

/**
 * Template reader: returns a value and does not write or call the store.
 * @param {Node} fn
 * @param {ReadonlySet<string>} stores
 */
function isTemplateReader(fn, stores) {
  if (fn.async) {
    return false;
  }
  let writes = false;
  walk(fn.body, (node) => {
    if (writes) {
      return;
    }
    if (node.type === 'AssignmentExpression' || node.type === 'UpdateExpression') {
      writes = true;
      return;
    }
    if (node.type !== 'CallExpression') {
      return;
    }
    const name = calleeName(node);
    if (name && WRITE_METHODS.has(name)) {
      writes = true;
      return;
    }
    if (
      node.callee.type === 'MemberExpression' &&
      !node.callee.computed &&
      node.callee.object.type === 'MemberExpression' &&
      !node.callee.object.computed &&
      node.callee.object.object.type === 'ThisExpression' &&
      node.callee.object.property.type === 'Identifier' &&
      stores.has(node.callee.object.property.name)
    ) {
      writes = true;
    }
  });
  if (writes) {
    return false;
  }
  if (fn.body.type !== 'BlockStatement') {
    return true;
  }
  return fn.body.body.some((stmt) => stmt.type === 'ReturnStatement' && stmt.argument != null);
}

/** @param {Node} statement */
function isSubmitGuard(statement) {
  if (isBareReturn(statement)) {
    return true;
  }
  const body = statement.type === 'BlockStatement' ? statement.body : [statement];
  return body.every((child) => {
    if (child.type !== 'ReturnStatement') {
      return false;
    }
    if (child.argument == null) {
      return true;
    }
    const peeled = peelExpression(child.argument);
    return (
      !!peeled &&
      (peeled.type === 'Literal' ||
        peeled.type === 'Identifier' ||
        (peeled.type === 'CallExpression' &&
          peeled.callee.type === 'MemberExpression' &&
          !peeled.callee.computed &&
          peeled.callee.object.type === 'Identifier' &&
          peeled.callee.object.name === 'Promise'))
    );
  });
}

/** @param {Node} fn */
function isFormTouchHelper(fn) {
  if (fn.body.type !== 'BlockStatement' || fn.body.body.length === 0) {
    return false;
  }
  let touched = false;
  walk(fn.body, (node) => {
    if (node.type !== 'CallExpression') {
      return;
    }
    const callee = node.callee;
    if (
      callee.type === 'MemberExpression' &&
      !callee.computed &&
      callee.property.type === 'Identifier' &&
      callee.property.name === 'markAsTouched'
    ) {
      touched = true;
    }
  });
  return touched;
}

/** @param {Node} statement */
function isConstructorWiring(statement) {
  if (statement.type !== 'ExpressionStatement') {
    return false;
  }
  const call = peelExpression(statement.expression);
  if (!call || call.type !== 'CallExpression') {
    return false;
  }
  const name = calleeName(call);
  if (name === 'afterNextRender' || name === 'afterRenderEffect') {
    return true;
  }
  if (
    call.callee.type === 'MemberExpression' &&
    !call.callee.computed &&
    call.callee.property.type === 'Identifier' &&
    call.callee.property.name === 'onDestroy'
  ) {
    return true;
  }
  if (calleeName(call) === 'inject') {
    return true;
  }
  if (
    call.callee.type === 'MemberExpression' &&
    !call.callee.computed &&
    call.callee.object.type === 'ThisExpression'
  ) {
    return true;
  }
  if (
    call.callee.type === 'MemberExpression' &&
    !call.callee.computed &&
    call.callee.object.type === 'MemberExpression' &&
    !call.callee.object.computed &&
    call.callee.object.object.type === 'ThisExpression'
  ) {
    return true;
  }
  return false;
}

/** @param {import('eslint').Rule.RuleContext} context @param {Node} classNode */
function reportClassShape(context, classNode) {
  const fields = collectFields(classNode);
  /** @type {Set<string>} */
  const allowedReads = new Set([...fields.locals, ...fields.dialogs]);

  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const name of fields.computeds) {
      if (allowedReads.has(name)) {
        continue;
      }
      const element = fields.computedNodes.get(name);
      const init = element && element.type === 'PropertyDefinition' ? element.value : null;
      const callback =
        init && init.type === 'CallExpression' ? init.arguments[0] : null;
      if (
        !callback ||
        (callback.type !== 'ArrowFunctionExpression' && callback.type !== 'FunctionExpression')
      ) {
        continue;
      }
      const illegal = illegalThisRead(callback, allowedReads, fields.stores);
      if (!illegal) {
        allowedReads.add(name);
        progressed = true;
      }
    }
  }

  for (const name of fields.computeds) {
    if (allowedReads.has(name)) {
      continue;
    }
    const element = fields.computedNodes.get(name);
    context.report({
      node: element ?? classNode,
      message:
        'Derive this on the store. A component computed may only read inputs, models, local signals, and view children.',
    });
  }

  for (const element of classElements(classNode)) {
    if (element.type === 'PropertyDefinition') {
      if (element.static) {
        context.report({
          node: element,
          message: 'A component class holds instance fields for binding. Move static state out.',
        });
        continue;
      }
      const name = propertyName(element);
      if (!element.value) {
        context.report({
          node: element,
          message:
            'A component field is an input, output, model, view child, local signal, form, computed, or injected store.',
        });
        continue;
      }
      const injected = injectTarget(element.value);
      if (injected) {
        if (!isAllowedInject(injected)) {
          context.report({
            node: element,
            message:
              'A component injects its store, ElementRef, DestroyRef, or dialog data. To close a dialog use [mat-dialog-close], or provide a dialog-scoped store that injects MatDialogRef. Other dependencies belong on the store.',
          });
        }
        continue;
      }
      if (factoryName(element.value) === 'linkedSignal') {
        const illegal = illegalThisRead(
          element.value,
          new Set([...allowedReads, ...fields.stores]),
          new Set(),
        );
        if (illegal) {
          context.report({
            node: element,
            message:
              'A component linkedSignal may only read inputs, local signals, and the store.',
          });
        }
        continue;
      }
      if (factoryName(element.value) || fields.locals.has(name ?? '')) {
        continue;
      }
      if (name && fields.computeds.has(name)) {
        continue;
      }
      if (
        element.value.type === 'Identifier' ||
        element.value.type === 'Literal' ||
        element.value.type === 'ArrayExpression'
      ) {
        continue;
      }
      context.report({
        node: element,
        message:
          'A component field is an input, output, model, view child, local signal, form, computed, or injected store. Read the store from the template.',
      });
      continue;
    }

    if (element.type !== 'MethodDefinition' || element.static) {
      if (element.type !== 'MethodDefinition') {
        context.report({
          node: element,
          message: 'A component class holds fields, a wiring constructor, and thin methods.',
        });
      }
      continue;
    }

    const fn = element.value;
    if (element.kind === 'constructor') {
      if (!fn.body || fn.body.type !== 'BlockStatement') {
        continue;
      }
      for (const statement of fn.body.body) {
        if (!isConstructorWiring(statement)) {
          context.report({
            node: statement,
            message:
              'A constructor wires the store or a focus/scroll render hook. Move other work to the store.',
          });
        }
      }
      continue;
    }

    if (
      !fn ||
      (fn.type !== 'FunctionExpression' && fn.type !== 'ArrowFunctionExpression') ||
      !fn.body
    ) {
      continue;
    }
    if (isTemplateReader(fn, fields.stores) || isFormTouchHelper(fn)) {
      continue;
    }
    if (fn.body.type === 'BlockStatement' && isThinHandler(fn.body.body, fields)) {
      continue;
    }
    if (fn.body.type !== 'BlockStatement' && isAllowedCall(fn.body, fields)) {
      continue;
    }
    context.report({
      node: element,
      message:
        'Keep this method to one store call, one output.emit(), one signal set/update, a submit() of that shape, or a template reader that only returns a value.',
    });
  }
}

const componentImports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'A component file may import Angular, other components, its store, utils, and core models.',
    },
    schema: [],
    messages: {
      forbid:
        'A component may import Angular, other components, a *.store, utils, a *.schema, and core/models. Move {{source}} behind the store.',
    },
  },
  create(context) {
    let isComponent = false;
    /** @type {import('estree').ImportDeclaration[]} */
    const imports = [];
    return {
      Decorator(node) {
        if (calleeName(node.expression) === 'Component') {
          isComponent = true;
        }
      },
      ImportDeclaration(node) {
        imports.push(node);
      },
      'Program:exit'() {
        if (!isComponent) {
          return;
        }
        const filename = context.filename;
        for (const node of imports) {
          if (node.importKind === 'type') {
            continue;
          }
          if (node.specifiers.every((specifier) => specifier.importKind === 'type')) {
            continue;
          }
          if (typeof node.source.value !== 'string') {
            continue;
          }
          const source = node.source.value;
          if (source.startsWith('@angular/')) {
            continue;
          }
          const resolved = filename ? resolveAppModule(filename, source) : null;
          if (resolved && isAllowedAppImport(resolved)) {
            continue;
          }
          context.report({ node, messageId: 'forbid', data: { source } });
        }
      },
    };
  },
};

const componentShape = {
  meta: {
    type: 'problem',
    docs: {
      description: 'A component class binds and delegates.',
    },
    schema: [],
  },
  create(context) {
    return {
      Program(node) {
        const hasComponent = node.body.some((statement) => {
          const declaration =
            statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
          return (
            !!declaration &&
            (declaration.type === 'ClassDeclaration' || declaration.type === 'ClassExpression') &&
            hasComponentDecorator(declaration)
          );
        });
        if (!hasComponent) {
          return;
        }
        for (const statement of node.body) {
          if (statement.type === 'ImportDeclaration') {
            continue;
          }
          const declaration =
            statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
          if (!declaration) {
            continue;
          }
          if (
            declaration.type === 'ClassDeclaration' ||
            declaration.type === 'TSInterfaceDeclaration' ||
            declaration.type === 'TSTypeAliasDeclaration'
          ) {
            continue;
          }
          context.report({
            node: statement,
            message:
              'A component file holds imports, types, and one component class. Move other declarations to the store or utils.',
          });
        }
      },
      'ClassDeclaration, ClassExpression'(node) {
        if (!hasComponentDecorator(node)) {
          return;
        }
        reportClassShape(context, node);
      },
    };
  },
};

const componentMaxLines = {
  meta: {
    type: 'problem',
    docs: {
      description: 'A component file stays within 200 lines, and its template within 80.',
    },
    schema: [],
    messages: {
      file: 'A component file stays at or under {{max}} lines. Split a large template into child components.',
      template:
        'A template stays at or under {{max}} lines. Extract each region as a child component with inputs and outputs.',
    },
  },
  create(context) {
    return {
      'ClassDeclaration, ClassExpression'(node) {
        if (!hasComponentDecorator(node)) {
          return;
        }
        const lineCount = context.sourceCode.lines.length;
        if (lineCount > FILE_MAX_LINES) {
          context.report({
            node,
            messageId: 'file',
            data: { max: String(FILE_MAX_LINES) },
          });
        }
        const decorator = componentDecorator(node);
        const metadata =
          decorator && decorator.expression.type === 'CallExpression'
            ? decorator.expression.arguments[0]
            : null;
        if (!metadata || metadata.type !== 'ObjectExpression') {
          return;
        }
        for (const prop of metadata.properties) {
          if (prop.type !== 'Property' || propertyName(prop) !== 'template') {
            continue;
          }
          if (prop.value.type !== 'TemplateLiteral' && prop.value.type !== 'Literal') {
            continue;
          }
          const text =
            prop.value.type === 'TemplateLiteral'
              ? prop.value.quasis.map((quasi) => quasi.value.cooked ?? '').join('')
              : typeof prop.value.value === 'string'
                ? prop.value.value
                : '';
          const templateLines = text.split(/\n/).length;
          if (templateLines > TEMPLATE_MAX_LINES) {
            context.report({
              node: prop,
              messageId: 'template',
              data: { max: String(TEMPLATE_MAX_LINES) },
            });
          }
        }
      },
    };
  },
};

module.exports = {
  componentImports,
  componentShape,
  componentMaxLines,
};


