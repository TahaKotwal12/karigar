import tseslint from 'typescript-eslint';

const NO_VSCODE = 'src/core must not import vscode. Use a port from src/core/ports.ts.';

// The named import drags every language of zod's messages into the bundle.
const ZOD_WHOLE = {
  selector:
    "ImportDeclaration[source.value=/^zod/][importKind!='type'] > :matches(ImportSpecifier[imported.name='z'], ImportDefaultSpecifier)",
  message: "Write `import * as z from 'zod'`: it keeps the bundle small.",
};

export default tseslint.config(
  {
    ignores: [
      'out/',
      'dist/',
      'coverage/',
      '.vscode-test/',
      'node_modules/',
      'website/dist/',
      'website/public/panel/main.js',
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    rules: { '@typescript-eslint/no-explicit-any': 'error' },
  },
  {
    files: ['{src,webview}/**/*.{ts,tsx,mts,cts}'],
    rules: { 'no-restricted-syntax': ['error', ZOD_WHOLE] },
  },
  {
    files: ['src/core/**/*.{ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'vscode', message: NO_VSCODE }],
          // Host code imports vscode, so core must not reach it either.
          patterns: [{ group: ['**/host', '**/host/**'], message: NO_VSCODE }],
        },
      ],
      // no-restricted-imports does not see these forms.
      'no-restricted-syntax': [
        'error',
        ZOD_WHOLE,
        { selector: "ImportExpression[source.value='vscode']", message: NO_VSCODE },
        {
          selector: "ImportExpression TemplateElement[value.raw='vscode']",
          message: NO_VSCODE,
        },
        { selector: "TSImportType Literal[value='vscode']", message: NO_VSCODE },
        {
          selector: "CallExpression[callee.name='require'][arguments.0.value='vscode']",
          message: NO_VSCODE,
        },
      ],
    },
  },
);
