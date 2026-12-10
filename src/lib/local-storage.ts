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
 */

interface LocalThread {
  thread: Thread;
  firstMessage: UserMessage;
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

export function createLocalStorage(): ChatStorage {
  const threads = new Map<string, LocalThread>();
  let counter = 0;

  return {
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
        threads.set(thread.id, { thread, firstMessage });
        return thread;
      },
      async getMessages(threadId: string): Promise<Message[]> {
        const entry = threads.get(threadId);
        return entry ? [entry.firstMessage as Message] : [];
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
