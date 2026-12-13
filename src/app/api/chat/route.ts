import { getGraph } from "@/agent";
import { resolveRequestedModel } from "@/lib/models";
import { openui, ownsThread } from "@/lib/openui";
import {
  coerceMessageLikeToMessage,
  isHumanMessage,
  type BaseMessageLike,
} from "@langchain/core/messages";

export const runtime = "nodejs";

/**
 * Stream native LangGraph events. The earlier turns come from the thread's conversation, so only
 * the browser's last message, the new question, is used.
 */
export async function POST(request: Request) {
  let body: { messages?: BaseMessageLike[]; threadId?: string; model?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "request body must be valid JSON" }, { status: 400 });
  }
  // Valid JSON is not necessarily an object: `null` parses fine, and
  // destructuring it would throw outside any guard into an empty 500.
  if (!body || typeof body !== "object") {
    return Response.json({ error: "request body must be a JSON object" }, { status: 400 });
  }
  const { messages: input, threadId, model: requestedModel } = body;

  if (!Array.isArray(input) || input.length === 0) {
    return Response.json({ error: "messages must be a non-empty array" }, { status: 400 });
  }

  if (typeof threadId !== "string" || !threadId.trim()) {
    return Response.json({ error: "threadId is required" }, { status: 400 });
  }

  let messages;
  try {
    messages = input.map(coerceMessageLikeToMessage);
  } catch {
    return Response.json(
      { error: "messages must contain valid LangGraph messages" },
      { status: 400 },
    );
  }
  const question = messages.at(-1)!;
  if (!isHumanMessage(question)) {
    return Response.json({ error: "messages must end with a user message" }, { status: 400 });
  }

  const model = resolveRequestedModel(requestedModel);
  if (!model) {
    return Response.json({ error: "model is not available in this agent" }, { status: 400 });
  }

  try {
    // Local-storage resilience mode (see lib/local-storage.ts): the thread
    // exists only in the browser, so history comes from the request and the
    // turn is not persisted to OpenUI Cloud. Gated by env so a normal
    // deployment never accepts browser-supplied history.
    const isLocalThread =
      threadId.startsWith("local-") && process.env.ALLOW_LOCAL_THREADS === "1";

    let history;
    if (isLocalThread) {
      history = messages.slice(0, -1);
    } else {
      if (!(await ownsThread(threadId, request.signal))) {
        return Response.json({ error: "Thread not found" }, { status: 404 });
      }
      const items = await openui.langgraph.conversations.items.list(threadId, {
        signal: request.signal,
      });
      history = items.map(coerceMessageLikeToMessage);
    }

    const stream = await getGraph().stream(
      {
        messages: [...history, question],
        model,
        conversationId: threadId,
        turnStart: history.length,
        persist: !isLocalThread,
      },
      { streamMode: "messages", encoding: "text/event-stream", signal: request.signal },
    );

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  } catch (error) {
    // Upstream failures (cloud conversations API, a missing THESYS_API_KEY,
    // …) used to surface as an empty 500. Say what happened instead.
    console.error("[chat] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : "chat request failed" },
      { status: 500 },
    );
  }
}
