/**
 * Every message the extension and its chat view may send each other. Both sides
 * check what arrives and drop anything else.
 */
import * as z from 'zod';

// zod would otherwise try "new Function", which the view's security policy forbids.
z.config({ jitless: true });

export const MAX_INPUT = 100_000;
/** Pictures and files together. */
export const MAX_PICTURES = 4;
/** A 10 MB file written as base64 text. */
export const MAX_FILE_CHARS = 14_000_000;
/** A 3.75 MB picture written as base64 text. */
export const MAX_PICTURE_CHARS = 5_300_000;

const id = z.string().min(1);

export const itemSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('message'),
    id,
    role: z.enum(['user', 'assistant']),
    text: z.string(),
  }),
  z.strictObject({
    kind: z.literal('tool'),
    id,
    name: z.string(),
    status: z.enum(['running', 'done', 'failed']),
    /** The file, command or search it works on. */
    target: z.string().optional(),
    /** The start of what it answered. */
    result: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('notice'),
    id,
    level: z.enum(['warning', 'error']),
    text: z.string(),
    /** What the user can do about it. */
    fix: z.string().optional(),
  }),
  /** A question the user must answer before the agent goes on. */
  z.strictObject({
    kind: z.literal('approval'),
    id,
    what: z.enum(['write', 'delete', 'read', 'exec']),
    risk: z.enum(['write', 'delete', 'read', 'exec-safe', 'exec-other']),
    title: z.string(),
    path: z.string().optional(),
    command: z.string().optional(),
    cwd: z.string().optional(),
    reason: z.string().optional(),
    diff: z.string().optional(),
    added: z.number().optional(),
    removed: z.number().optional(),
    sensitive: z.boolean(),
    always: z.string().optional(),
    editable: z.string().optional(),
    /** Who uses what the change touches. */
    impact: z
      .strictObject({
        items: z
          .array(
            z.strictObject({
              name: z.string(),
              kind: z.string(),
              at: z.string(),
              answered: z.boolean(),
              total: z.number(),
              files: z.number(),
              partial: z.literal(true).optional(),
              places: z.array(z.string()),
            }),
          )
          .max(10),
        note: z.string().optional(),
      })
      .optional(),
    status: z.enum(['pending', 'approved', 'rejected', 'cancelled']),
    note: z.string().optional(),
  }),
]);

const modeSchema = z.enum(['ask', 'act', 'pipeline']);
/** The host reads no more than this to judge a request. */
export const MAX_SUGGEST = 4000;

/** Attachments not sent yet. The extension keeps them while the page is gone. */
const held = z
  .array(
    z.union([
      z.strictObject({
        name: z.string().max(300),
        data: z.string().min(1).max(MAX_PICTURE_CHARS),
        mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
      }),
      z.strictObject({
        name: z.string().max(300),
        data: z.string().min(1).max(MAX_FILE_CHARS),
        mediaType: z.literal('file'),
      }),
    ]),
  )
  .max(MAX_PICTURES);

const toHost = z.discriminatedUnion('type', [
  /** The view has (re)loaded and wants the whole chat. */
  z.strictObject({ type: z.literal('ready') }),
  z.strictObject({
    type: z.literal('send'),
    text: z.string().min(1).max(MAX_INPUT),
    /** Pictures as base64. The extension checks what they really are. */
    images: z
      .array(
        z.strictObject({
          name: z.string().max(300),
          data: z.string().min(1).max(MAX_PICTURE_CHARS),
        }),
      )
      .max(MAX_PICTURES)
      .optional(),
    /** Other attached files. The extension reads the words out of them. */
    files: z
      .array(
        z.strictObject({
          name: z.string().max(300),
          data: z.string().min(1).max(MAX_FILE_CHARS),
        }),
      )
      .max(MAX_PICTURES)
      .optional(),
  }),
  z.strictObject({ type: z.literal('stop') }),
  /** The microphone button: the cursor is already in the message box. */
  z.strictObject({ type: z.literal('voice_typing') }),
  z.strictObject({ type: z.literal('hold_pictures'), images: held }),
  /** Put the files back to before the last reply's changes. */
  z.strictObject({ type: z.literal('undo') }),
  /** The user's answer on an approval card. */
  z.strictObject({
    type: z.literal('decide'),
    id,
    approved: z.boolean(),
    reason: z.string().max(1000).optional(),
    edited: z.string().max(MAX_INPUT).optional(),
    always: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal('view_diff'), id }),
  /** The user typed "@text": which files fit? `n` pairs the answer with the question. */
  z.strictObject({
    type: z.literal('search_files'),
    n: z.number().int(),
    query: z.string().max(200),
  }),
  /** Show the saved chats. */
  z.strictObject({ type: z.literal('history') }),
  z.strictObject({ type: z.literal('open_session'), id }),
  z.strictObject({ type: z.literal('delete_session'), id }),
  z.strictObject({ type: z.literal('new_chat') }),
  /** Open the settings tab. */
  z.strictObject({ type: z.literal('open_settings') }),
  /** Open the menu for plug-in (MCP) servers. */
  z.strictObject({ type: z.literal('open_plugins') }),
  /** The user picked Ask, Act or Pipeline. The host may answer with another mode. */
  z.strictObject({ type: z.literal('set_mode'), mode: modeSchema }),
  /** The user is typing a request: would the Pipeline suit it? `n` pairs the answer. */
  z.strictObject({
    type: z.literal('suggest_mode'),
    n: z.number().int(),
    text: z.string().max(MAX_SUGGEST),
  }),
]);

const status = {
  model: z.string().optional(),
  usage: z
    .strictObject({
      tokens: z.number(),
      costUsd: z.number().optional(),
      estimated: z.boolean(),
    })
    .optional(),
  /** How full the model's context window was at the last reply, in tokens. */
  context: z
    .strictObject({
      used: z.number(),
      limit: z.number().optional(),
      /** True when nobody reported the size of the window. */
      assumed: z.boolean().optional(),
    })
    .optional(),
  /** The agent asked a question and waits for the answer. */
  waiting: z.boolean().optional(),
  /** Kinds of action that now go ahead without asking. */
  auto: z.array(z.string()).optional(),
  counts: z
    .strictObject({ approved: z.number(), rejected: z.number(), auto: z.number() })
    .optional(),
  /** The mode in force (the host may have changed the one asked for). */
  mode: modeSchema.optional(),
  /** True when the last changes can be undone. */
  canUndo: z.boolean().optional(),
  /** False in a workspace the user has not trusted: only Ask works there. */
  trusted: z.boolean().optional(),
};

const toWebview = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('state'),
    items: z.array(itemSchema),
    running: z.boolean(),
    /** Keep the list of saved chats open (a chat was deleted, not opened). */
    keepList: z.boolean().optional(),
    ...status,
  }),
  /** Replaces the labels around the chat. */
  z.strictObject({ type: z.literal('status'), ...status }),
  z.strictObject({ type: z.literal('remove'), id }),
  /** Unsent pictures, handed back to a page that was rebuilt. */
  z.strictObject({ type: z.literal('held_pictures'), images: held }),
  /** Text from the editor, to put in the message box. */
  z.strictObject({ type: z.literal('compose'), text: z.string().max(60_000) }),
  /** A message was not accepted: give the text back to the user. */
  z.strictObject({ type: z.literal('rejected'), text: z.string() }),
  z.strictObject({
    type: z.literal('files'),
    n: z.number().int(),
    files: z.array(z.string().max(500)).max(50),
    failed: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal('sessions'),
    sessions: z.array(z.strictObject({ id, title: z.string(), updatedAt: z.number() })),
    failed: z.boolean().optional(),
    /** Something to tell the user inside the list. */
    note: z.string().optional(),
  }),
  /** Adds an item, or replaces the one with the same id. */
  z.strictObject({ type: z.literal('item'), item: itemSchema }),
  z.strictObject({ type: z.literal('append'), id, text: z.string() }),
  z.strictObject({ type: z.literal('running'), running: z.boolean() }),
  /** The slash commands for the menu. */
  z.strictObject({
    type: z.literal('slash_commands'),
    commands: z
      .array(z.strictObject({ name: z.string().max(30), summary: z.string().max(200) }))
      .max(50),
  }),
  /** Whether the Pipeline would suit the request typed (answer to `suggest_mode`). */
  z.strictObject({
    type: z.literal('mode_hint'),
    n: z.number().int(),
    reason: z.string().optional(),
  }),
]);

export type ChatMode = z.infer<typeof modeSchema>;
export type Item = z.infer<typeof itemSchema>;
export type ToHost = z.infer<typeof toHost>;
export type ToWebview = z.infer<typeof toWebview>;
export type SavedChat = Extract<ToWebview, { type: 'sessions' }>['sessions'][number];
export type Status = Omit<Extract<ToWebview, { type: 'status' }>, 'type'>;

export const parseToHost = (data: unknown): ToHost | undefined =>
  toHost.safeParse(data).data;

export const parseToWebview = (data: unknown): ToWebview | undefined =>
  toWebview.safeParse(data).data;

export type HeldPictures = z.infer<typeof held>;
