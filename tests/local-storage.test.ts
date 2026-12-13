import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Message, UserMessage } from "@openuidev/react-headless";

import { createLocalStorage } from "../src/lib/local-storage.ts";

const userMessage = (text: string): UserMessage =>
  ({ id: `user-${text}`, role: "user", content: text }) as unknown as UserMessage;

const assistantMessage = (text: string): Message =>
  ({ id: `assistant-${text}`, role: "assistant", content: text }) as unknown as Message;

const toolCallMessage = (callId: string, args: string): Message =>
  ({
    id: `assistant-${callId}`,
    role: "assistant",
    toolCalls: [
      { id: callId, type: "function", function: { name: "advance_form", arguments: args } },
    ],
  }) as unknown as Message;

const toolResultMessage = (callId: string, content: string): Message =>
  ({ id: `tool-${callId}`, role: "tool", toolCallId: callId, content }) as unknown as Message;

/** Every replayed tool_call must have its tool result, and vice versa. */
function assertReplaySafe(messages: Message[]): void {
  const called = new Set<string>();
  const answered = new Set<string>();
  for (const message of messages) {
    if (message.role === "assistant") {
      for (const call of message.toolCalls ?? []) called.add(call.id);
    }
    if (message.role === "tool") answered.add(message.toolCallId);
  }
  assert.deepEqual([...answered].sort(), [...called].sort());
}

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

  it("drops a tool call interrupted mid-stream so reopened history replays cleanly", async () => {
    const storage = createLocalStorage();
    const first = userMessage("I would like to file a Permit to Keep a Houseplant");
    const thread = await storage.thread.createThread(first);

    // Stream aborted while advance_form arguments were still arriving:
    // the snapshot the store held at switch-away time.
    storage.syncMessages(thread.id, [
      first as Message,
      toolCallMessage("call-1", '{"action":"ans'),
    ]);

    const restored = await storage.thread.getMessages(thread.id);
    assert.deepEqual(restored, [first]);
    assertReplaySafe(restored);

    // Stream aborted after the call closed but before its result landed.
    storage.syncMessages(thread.id, [
      first as Message,
      toolCallMessage("call-1", '{"action":"answer"}'),
    ]);
    const restoredAgain = await storage.thread.getMessages(thread.id);
    assert.deepEqual(restoredAgain, [first]);
    assertReplaySafe(restoredAgain);

    // An orphaned tool result with no call is dropped too.
    storage.syncMessages(thread.id, [first as Message, toolResultMessage("ghost", "{}")]);
    assert.deepEqual(await storage.thread.getMessages(thread.id), [first]);
  });

  it("keeps completed tool exchanges whole and drops only the interrupted tail", async () => {
    const storage = createLocalStorage();
    const first = userMessage("open my case");
    const thread = await storage.thread.createThread(first);

    const completed: Message[] = [
      first as Message,
      toolCallMessage("call-1", '{"action":"start"}'),
      toolResultMessage("call-1", '{"stage":1}'),
      assistantMessage("Stage 1 fields issued."),
      userMessage("Gerald") as Message,
    ];
    // Second exchange interrupted before its result: tail is dropped,
    // everything up to the last completed exchange survives intact.
    storage.syncMessages(thread.id, [
      ...completed,
      toolCallMessage("call-2", '{"action":"answer"}'),
    ]);

    const restored = await storage.thread.getMessages(thread.id);
    assert.deepEqual(restored, completed);
    assertReplaySafe(restored);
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
