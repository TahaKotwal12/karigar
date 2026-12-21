/**
 * A workspace can hold several folders, but Karigar works in the first one only.
 * The returned function says so once for each folder it ends up working in.
 */
export function createFolderWarning(show: (text: string) => void) {
  let warned: string | undefined;
  return (names: readonly string[]): void => {
    const first = names.length > 1 ? names[0] : undefined;
    if (first !== undefined && first !== warned) {
      show(
        `Karigar works in one folder at a time, here "${first}". It does not read or change ` +
          'the other folders. To work in another one, open it on its own.',
      );
    }
    warned = first;
  };
}
