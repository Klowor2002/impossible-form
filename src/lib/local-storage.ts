import type {
  ChatStorage,
  Message,
  Thread,
  UserMessage,
} from "@openuidev/react-headless";

/**
 * In-memory thread storage: the resilience fallback for when OpenUI Cloud
 * storage is unreachable (token mint / conversations API down). Threads live
 * only for the page session — the game itself is unchanged: the agent still
 * runs server-side against OpenUI Gateway, and /api/chat takes the history
 * from the request for `local-` thread ids (gated server-side by
 * ALLOW_LOCAL_THREADS). Cloud storage remains the default; this mode is
 * selected with NEXT_PUBLIC_STORAGE_MODE=local.
 *
 * The ChatStorage interface has no "append message" hook — in cloud mode the
 * server-side persist middleware writes later turns to the cloud. So the
 * chat UI mirrors its live message list back here via `syncMessages` (see
 * LocalMessagesSync in components/cloud-chat.tsx); without it, switching
 * away from a thread and back would reload only the first user message and
 * the in-progress form would vanish.
 *
 * Only the replay-safe prefix is kept: a streamed snapshot taken while a
 * tool call is still in flight (switching chats aborts the stream, leaving
 * an assistant message whose toolCalls have no results yet) must not be
 * restored as history — replayed through /api/chat, an `ai` message with
 * tool_calls and no matching `tool` result is rejected by Chat Completions
 * providers, permanently poisoning the thread. Incomplete tool exchanges
 * are dropped; completed ones are kept whole.
 */

interface LocalThread {
  thread: Thread;
  messages: Message[];
}

export interface LocalChatStorage extends ChatStorage {
  syncMessages: (threadId: string, messages: Message[]) => void;
}

function titleFrom(message: UserMessage): string {
  const content = (message as { content?: unknown }).content;
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .map((part) =>
              part && typeof part === "object" && "text" in part
                ? String((part as { text?: unknown }).text ?? "")
                : "",
            )
            .join(" ")
        : "";
  const trimmed = text.trim().replace(/\s+/g, " ");
  return trimmed ? trimmed.slice(0, 60) : "New permit";
}

function toolCallIds(message: Message): string[] {
  return message.role === "assistant"
    ? (message.toolCalls?.map((call) => call.id) ?? [])
    : [];
}

/** The longest prefix that replays cleanly: every tool call has its result. */
function replaySafePrefix(messages: Message[]): Message[] {
  const settled: Message[] = [];
  let pending: string[] | null = null;
  let buffer: Message[] = [];

  for (const message of messages) {
    // A user or assistant message arriving before every pending call got
    // its result means that exchange never finished (stream interrupted):
    // drop it and restart at a settled boundary.
    if (
      pending !== null &&
      (message.role === "user" || message.role === "assistant")
    ) {
      pending = null;
      buffer = [];
    }

    if (message.role === "tool") {
      if (pending === null) continue; // orphan result — drop
      buffer.push(message);
      pending = pending.filter((id) => id !== message.toolCallId);
      if (pending.length === 0) {
        settled.push(...buffer);
        buffer = [];
        pending = null;
      }
      continue;
    }

    const calls = toolCallIds(message);
    if (calls.length > 0) {
      pending = [...calls];
      buffer = [message];
      continue;
    }

    if (pending !== null) {
      // Fidelity messages between a call and its results are kept only
      // if the exchange completes.
      buffer.push(message);
      continue;
    }

    settled.push(message);
  }

  // Anything still buffered has unresolved calls — excluded by design.
  return settled;
}

export function createLocalStorage(): LocalChatStorage {
  const threads = new Map<string, LocalThread>();
  let counter = 0;

  return {
    syncMessages(threadId, messages) {
      const entry = threads.get(threadId);
      // The store clears messages while a thread switch is loading; never
      // let that transient empty list overwrite the saved history. What is
      // saved is the replay-safe prefix (see the header comment), so a
      // snapshot interrupted mid-tool-call can't poison a restored thread.
      if (!entry) return;
      const safe = replaySafePrefix(messages);
      if (safe.length === 0) return;
      // The store's selectThread applies a getMessages result without
      // rechecking that its thread is still the selected one, so a stale
      // list from another thread can be rendered (and thus synced) under
      // this thread id. A thread's first message is its identity anchor —
      // createThread stored it and every legitimate live list starts with
      // it — so refuse to persist a list that starts with a different
      // message id over this thread's history.
      const savedFirstId = (entry.messages[0] as { id?: unknown } | undefined)?.id;
      const incomingFirstId = (safe[0] as { id?: unknown } | undefined)?.id;
      if (savedFirstId && incomingFirstId && savedFirstId !== incomingFirstId) return;
      entry.messages = safe;
    },
    thread: {
      async listThreads() {
        return {
          threads: [...threads.values()]
            .map((entry) => entry.thread)
            .sort((a, b) => Number(b.createdAt) - Number(a.createdAt)),
        };
      },
      async createThread(firstMessage: UserMessage) {
        counter += 1;
        const thread: Thread = {
          id: `local-${Date.now()}-${counter}`,
          title: titleFrom(firstMessage),
          createdAt: Date.now(),
        };
        threads.set(thread.id, { thread, messages: [firstMessage as Message] });
        return thread;
      },
      async getMessages(threadId: string): Promise<Message[]> {
        const entry = threads.get(threadId);
        return entry ? [...entry.messages] : [];
      },
      async updateThread(thread: Thread) {
        const entry = threads.get(thread.id);
        if (entry) entry.thread = { ...entry.thread, ...thread };
        return entry ? entry.thread : thread;
      },
      async deleteThread(id: string) {
        threads.delete(id);
      },
    },
  };
}
