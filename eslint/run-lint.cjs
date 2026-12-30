const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const gradual = process.argv[2] === '--gradual';

function hasLintFiles(dir) {
  if (!fs.existsSync(dir)) return false;
  return fs.readdirSync(dir, { withFileTypes: true }).some((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? hasLintFiles(full) : /\.(ts|html)$/.test(entry.name);
  });
}

const ng = 'node_modules/@angular/cli/bin/ng.js';
const eslint = 'node_modules/eslint/bin/eslint.js';
const config = gradual ? ['--eslint-config', 'eslint.gradual.config.js'] : [];

function collect(bin, args) {
  const result = spawnSync(process.execPath, [path.join(root, bin), ...args], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) failed = true;
}

let failed = false;
collect(ng, ['lint', ...config]);
if (hasLintFiles(path.join(root, 'e2e'))) {
  collect(eslint, [
    '--no-config-lookup',
    '--config',
    gradual ? 'eslint.gradual.config.js' : 'eslint.config.js',
    'e2e/**/*.ts',
  ]);
}
collect('node_modules/stylelint/bin/stylelint.mjs', ['src/**/*.scss']);
if (failed) process.exit(1);
