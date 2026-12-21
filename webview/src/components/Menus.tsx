export type FileResults =
  | { status: 'loading' }
  | { status: 'failed'; query: string }
  | { status: 'ready'; query: string; files: readonly string[] };

export const MENTION_LIST = 'karigar-mention-list';
export const optionId = (index: number) => `karigar-mention-${index}`;

export function MentionMenu({
  results,
  active,
  onPick,
}: {
  results: FileResults;
  active: number;
  onPick(path: string): void;
}) {
  if (results.status === 'loading') {
    return (
      <div className="menu" role="status">
        Searching files…
      </div>
    );
  }
  if (results.status === 'failed') {
    return (
      <div className="menu" role="alert">
        Could not search your files. Keep typing to try again.
      </div>
    );
  }
  if (results.files.length === 0) {
    return (
      <div className="menu" role="status">
        No matching files.
      </div>
    );
  }
  return (
    <ul className="menu" id={MENTION_LIST} role="listbox" aria-label="Files to attach">
      {results.files.map((path, index) => (
        <li
          key={path}
          id={optionId(index)}
          role="option"
          aria-selected={index === active}
          className={index === active ? 'active' : undefined}
          // Pressing keeps the typing focus in the box.
          onMouseDown={(event) => {
            event.preventDefault();
            onPick(path);
          }}
        >
          {path}
        </li>
      ))}
    </ul>
  );
}

export interface SlashItem {
  name: string;
  summary: string;
}

export const SLASH_LIST = 'karigar-slash-list';
export const slashOptionId = (index: number) => `karigar-slash-${index}`;

/** The commands whose name starts with what was typed after the "/". */
export function slashMatches(commands: readonly SlashItem[], typed: string): SlashItem[] {
  return commands.filter(({ name }) => name.startsWith(typed.toLowerCase()));
}

export function SlashMenu({
  commands,
  typed,
  active,
  onPick,
}: {
  commands: readonly SlashItem[];
  typed: string;
  active: number;
  onPick(name: string): void;
}) {
  const shown = slashMatches(commands, typed);
  if (shown.length === 0) {
    return (
      <div className="menu" role="status">
        No such command. Type /help to see them.
      </div>
    );
  }
  return (
    <ul className="menu" id={SLASH_LIST} role="listbox" aria-label="Slash commands">
      {shown.map(({ name, summary }, index) => (
        <li
          key={name}
          id={slashOptionId(index)}
          role="option"
          aria-selected={index === active}
          className={index === active ? 'active' : undefined}
          // Pressing keeps the typing focus in the box.
          onMouseDown={(event) => {
            event.preventDefault();
            onPick(name);
          }}
        >
          <strong>/{name}</strong> {summary}
        </li>
      ))}
    </ul>
  );
}
