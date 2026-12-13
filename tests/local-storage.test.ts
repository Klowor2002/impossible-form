import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Message, UserMessage } from "@openuidev/react-headless";

import { createLocalStorage } from "../src/lib/local-storage.ts";

const userMessage = (text: string): UserMessage =>
  ({ id: `user-${text}`, role: "user", content: text }) as unknown as UserMessage;

const assistantMessage = (text: string): Message =>
  ({ id: `assistant-${text}`, role: "assistant", content: text }) as unknown as Message;

describe("local-storage resilience mode", () => {
  it("restores the full conversation after a thread switch, not just the first message", async () => {
    const storage = createLocalStorage();
    const first = userMessage("I would like to file a permit");
    const thread = await storage.thread.createThread(first);

    assert.deepEqual(await storage.thread.getMessages(thread.id), [first]);

    const conversation: Message[] = [
      first as Message,
      assistantMessage("Stage 1 of 5: the form regenerates."),
      userMessage("Gerald the monstera") as Message,
      assistantMessage("Stage 2 fields issued."),
    ];
    storage.syncMessages(thread.id, conversation);
    assert.deepEqual(await storage.thread.getMessages(thread.id), conversation);
  });

  it("ignores the empty list the store shows mid-switch instead of wiping history", async () => {
    const storage = createLocalStorage();
    const first = userMessage("open my case");
    const thread = await storage.thread.createThread(first);
    const conversation: Message[] = [first as Message, assistantMessage("Case opened.")];
    storage.syncMessages(thread.id, conversation);

    storage.syncMessages(thread.id, []);
    assert.deepEqual(await storage.thread.getMessages(thread.id), conversation);
  });

  it("refuses to persist another thread's stale message list under this thread", async () => {
    const storage = createLocalStorage();
    const firstA = userMessage("permit for a houseplant");
    const threadA = await storage.thread.createThread(firstA);
    const firstB = userMessage("permit for a pet rock");
    const threadB = await storage.thread.createThread(firstB);

    const conversationA: Message[] = [firstA as Message, assistantMessage("Case A opened.")];
    storage.syncMessages(threadA.id, conversationA);

    // Simulate the store applying thread A's loaded messages while thread
    // B is selected: syncing A's list under B's id must not overwrite B.
    storage.syncMessages(threadB.id, conversationA);
    assert.deepEqual(await storage.thread.getMessages(threadB.id), [firstB]);
    assert.deepEqual(await storage.thread.getMessages(threadA.id), conversationA);

    // B's own legitimate updates still sync (same first-message identity).
    const conversationB: Message[] = [firstB as Message, assistantMessage("Case B opened.")];
    storage.syncMessages(threadB.id, conversationB);
    assert.deepEqual(await storage.thread.getMessages(threadB.id), conversationB);
  });

  it("forgets a deleted thread entirely", async () => {
    const storage = createLocalStorage();
    const thread = await storage.thread.createThread(userMessage("filed and regretted"));
    storage.syncMessages(thread.id, [
      userMessage("filed and regretted") as Message,
      assistantMessage("Noted. Forever."),
    ]);

    await storage.thread.deleteThread(thread.id);
    assert.deepEqual(await storage.thread.getMessages(thread.id), []);
    assert.deepEqual(await storage.thread.listThreads(), { threads: [] });
  });
});
