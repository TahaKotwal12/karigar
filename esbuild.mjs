import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');

// Short build log with file and line for errors.
const reporter = {
  name: 'reporter',
  setup(build) {
    build.onStart(() => console.log('[esbuild] build started'));
    build.onEnd((result) => {
      for (const { text, location } of result.errors) {
        console.error(`[esbuild] ${location?.file}:${location?.line}: ${text}`);
      }
      console.log('[esbuild] build finished');
    });
  },
};

const extension = {
  entryPoints: ['src/extension.ts'],
  outfile: 'out/extension.js',
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  external: ['vscode'],
  // Smaller and quicker to load. The source map still gives real names when developing.
  minify: !watch,
  // Prompt files are part of the bundle.
  loader: { '.md': 'text' },
  sourcemap: true,
  plugins: [reporter],
};

// The PDF libraries are large, so they are loaded only when first needed.
const pdf = {
  entryPoints: ['src/core/documents/pdf.ts'],
  outfile: 'out/pdf.js',
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  minify: !watch,
  // PDF.js asks where it is; a bundled file has to be told.
  define: { 'import.meta.url': 'bundleUrl' },
  banner: {
    js: "const bundleUrl = require('node:url').pathToFileURL(__filename).href;",
  },
  external: ['@napi-rs/canvas'],
  plugins: [reporter],
};

// The chat view runs in a browser-like page; its CSS comes out as main.css.
const webview = {
  entryPoints: ['webview/src/main.tsx'],
  outfile: 'out/webview/main.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  minify: !watch,
  sourcemap: watch,
  define: { 'process.env.NODE_ENV': watch ? '"development"' : '"production"' },
  plugins: [reporter],
};

for (const options of [extension, pdf, webview]) {
  if (watch) {
    const context = await esbuild.context(options);
    await context.watch();
  } else {
    await esbuild.build(options);
  }
}
