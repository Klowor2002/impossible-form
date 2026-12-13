"use client";

import { OpenUIWordmark } from "@/components/openui-wordmark";
import { usePersistedModel } from "@/hooks/use-persisted-model";
import { createLocalStorage } from "@/lib/local-storage";
import { MODEL_OPTIONS } from "@/lib/models";
import { OPENUI_LOGO, STARTERS } from "@/lib/starters";
import { library, ThemeProvider } from "@openuidev/intelligent-ui-library";
import type { ChatStorage, Message } from "@openuidev/react-headless";
import { useThread, useThreadList } from "@openuidev/react-headless";
import {
  AgentInterface,
  fetchLLM,
  langGraphAdapter,
  langGraphMessageFormat,
  ModelSwitcher,
  useOpenuiCloudStorage,
  useThemeModePreference,
  WelcomeMascot,
} from "@openuidev/react-ui";
import { useEffect, useMemo } from "react";

// Local mode only: mirror the live message list into the in-memory storage
// so switching threads away and back restores the whole conversation (the
// storage interface itself only ever sees the first message). Rendered as a
// plain AgentInterface child, which mounts inside the chat providers.
function LocalMessagesSync({
  syncMessages,
}: {
  syncMessages: (threadId: string, messages: Message[]) => void;
}) {
  const messages = useThread((state) => state.messages);
  const selectedThreadId = useThreadList((state) => state.selectedThreadId);
  useEffect(() => {
    if (selectedThreadId) syncMessages(selectedThreadId, messages);
  }, [messages, selectedThreadId, syncMessages]);
  return null;
}

function ChatShell({
  storage,
  syncMessages,
}: {
  storage: ChatStorage;
  syncMessages?: (threadId: string, messages: Message[]) => void;
}) {
  // Follows the system theme until the footer toggle is first used, then
  // remembers the choice.
  const { setPreference, mode } = useThemeModePreference();
  const [selectedModel, setSelectedModel] = usePersistedModel();
  // The /api/chat route runs the LangGraph agent in-process and streams its
  // native `messages`-mode SSE. Outgoing messages are converted to LangChain
  // shape here so the route can pass them to the graph as-is.
  const llm = fetchLLM({
    url: "/api/chat",
    streamAdapter: langGraphAdapter(),
    messageFormat: langGraphMessageFormat,
    body: { model: selectedModel },
  });

  return (
    <ThemeProvider mode={mode}>
      <AgentInterface
        storage={storage}
        llm={llm}
        componentLibrary={library}
        logoUrl={OPENUI_LOGO}
        theme={{ mode }}
        starters={STARTERS}
      >
        <AgentInterface.SidebarHeader agentName={<OpenUIWordmark mode={mode} />} />
        <AgentInterface.SidebarFooter>
          <AgentInterface.ThemeModeToggle mode={mode} onModeChange={setPreference} />
        </AgentInterface.SidebarFooter>
        <AgentInterface.MobileHeader
          agentName=""
          logo={
            <ModelSwitcher
              models={MODEL_OPTIONS}
              value={selectedModel}
              onValueChange={setSelectedModel}
            />
          }
        />
        <AgentInterface.ThreadHeader
          showChatTitle={false}
          start={
            <ModelSwitcher
              models={MODEL_OPTIONS}
              value={selectedModel}
              onValueChange={setSelectedModel}
            />
          }
        />
        <AgentInterface.Welcome
          image={<WelcomeMascot />}
          title="File a permit. Survive the paperwork."
          starterVariant="card"
          glowAnimation
        />
        {syncMessages ? <LocalMessagesSync syncMessages={syncMessages} /> : null}
      </AgentInterface>
    </ThemeProvider>
  );
}

function CloudChat() {
  const storage = useOpenuiCloudStorage({
    token: "/api/frontend-token",
    apiBaseUrl: "https://api.thesys.dev",
    features: { artifact: false },
  });
  return <ChatShell storage={storage} />;
}

function LocalChat() {
  // Resilience mode: threads live in page memory, so the game stays playable
  // while OpenUI Cloud storage is unreachable. The agent + Gateway path is
  // identical; only thread persistence changes. See lib/local-storage.ts.
  const storage = useMemo(() => createLocalStorage(), []);
  return <ChatShell storage={storage} syncMessages={storage.syncMessages} />;
}

export default function Chat() {
  return process.env.NEXT_PUBLIC_STORAGE_MODE === "local" ? (
    <LocalChat />
  ) : (
    <CloudChat />
  );
}
