/** Prompt files are built into the extension as text. */
declare module '*.md' {
  const text: string;
  export default text;
}
