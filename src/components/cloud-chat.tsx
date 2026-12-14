"use client";

import { DepartmentWordmark, PermitSeal } from "@/components/permit-seal";
import { usePersistedModel } from "@/hooks/use-persisted-model";
import { createLocalStorage } from "@/lib/local-storage";
import { MODEL_OPTIONS } from "@/lib/models";
import { OPENUI_LOGO, STARTERS } from "@/lib/starters";
import { library, ThemeProvider } from "@openuidev/intelligent-ui-library";
import type { ChatStorage } from "@openuidev/react-headless";
import {
  AgentInterface,
  fetchLLM,
  langGraphAdapter,
  langGraphMessageFormat,
  ModelSwitcher,
  useOpenuiCloudStorage,
  useThemeModePreference,
} from "@openuidev/react-ui";
import { useMemo } from "react";

function ChatShell({ storage }: { storage: ChatStorage }) {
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
        <AgentInterface.SidebarHeader agentName={<DepartmentWordmark />} />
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
          image={<PermitSeal />}
          title="File a permit. Survive the paperwork."
          description="Five stages. One patience meter. Earn the stamp."
          starterVariant="card"
        />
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
  return <ChatShell storage={storage} />;
}

export default function Chat() {
  return process.env.NEXT_PUBLIC_STORAGE_MODE === "local" ? (
    <LocalChat />
  ) : (
    <CloudChat />
  );
}
