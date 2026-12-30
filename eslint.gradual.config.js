// Optional configuration for adopting the kit in an existing app.
// Reports ESLint rule violations as warnings. Syntax and parsing errors still fail.
const base = require('./eslint.config.js');

function toWarning(entry) {
  if (entry === 'error' || entry === 2) return 'warn';
  if (Array.isArray(entry) && (entry[0] === 'error' || entry[0] === 2)) {
    return ['warn', ...entry.slice(1)];
  }
  return entry;
}

module.exports = Promise.resolve(base).then((configs) =>
  configs.map((config) => {
    if (!config.rules) return config;
    return {
      ...config,
      rules: Object.fromEntries(
        Object.entries(config.rules).map(([name, entry]) => [name, toWarning(entry)]),
      ),
    };
  }),
);
