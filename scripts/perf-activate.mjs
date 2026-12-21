/**
 * Times loading the built extension and running `activate`, with a pretend
 * `vscode` that accepts anything. One fresh process per measurement, so nothing
 * is cached. Prints milliseconds.
 */
import Module, { createRequire } from 'node:module';

const requireBuilt = createRequire(import.meta.url);

const anything = () =>
  new Proxy(function () {}, {
    get: (_target, key) =>
      key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : anything(),
    apply: () => anything(),
    construct: () => anything(),
  });
// The names must really be there: the bundle copies the module's own keys.
const vscode = Object.fromEntries(
  [
    'ConfigurationTarget',
    'Disposable',
    'ExtensionMode',
    'FileType',
    'ProgressLocation',
    'StatusBarAlignment',
    'Uri',
    'ViewColumn',
    'commands',
    'window',
  ].map((name) => [name, anything()]),
);
vscode.workspace = new Proxy(
  { workspaceFolders: undefined, isTrusted: true },
  { get: (target, name) => (name in target ? target[name] : anything()) },
);
const load = Module._load;
Module._load = function (request, ...rest) {
  return request === 'vscode' ? vscode : load.call(this, request, ...rest);
};

const [bundle, storage] = process.argv.slice(2);
const context = {
  subscriptions: [],
  secrets: anything(),
  extension: { packageJSON: { version: '0.0.0' } },
  extensionUri: anything(),
  globalStorageUri: { fsPath: storage },
  extensionMode: 1,
};
const before = performance.now();
requireBuilt(bundle).activate(context);
process.stdout.write(String(performance.now() - before));
process.exit(0);
