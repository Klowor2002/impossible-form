# The Impossible Form — file a permit, survive the paperwork

**Burn The Chat (OpenUI Buildathon) — Wildcard track entry.**

You file a simple permit — *a houseplant, a pet rock, existing on a Tuesday* — and the bureaucracy form **fights back**: every answer you give makes the form regenerate new absurd reactive fields. Declare 12 guests and a *Guest Velocity Declaration* appears. Mention a cactus and it demands an *Emotional Support Cactus Registration*, countersigned by the cactus.

The generated interface IS the game — the antagonist, the comedian and the engine are the same form:

- a header from the Department of Impossible Forms (Form No., Stage X of 5),
- a **patience meter** that drains with every field you answer (evasions cost extra),
- **Bureaucracy Points** for every field survived,
- and the form itself, regenerating from your answers across 5 stages.

Survive all 5 stages and the Department **stamps your permit** (with a permit number and a points bonus). Run out of patience and you get a **petty rejection letter** instead — *"A gnome objected. The Department sides with the gnome."* One appeal per game. Spend it wisely.

## How it works

- The model parses the player's answers and lays out each form screen in OpenUI Lang — but it never invents a field and never touches the score.
- The app's **`advance_form`** tool (`src/lib/tools/form-engine.ts`) is the deterministic game engine: it owns stage, patience, points, the seeded rotation of 18 absurd fields, the one-time appeal, and the stamped/rejected verdict. The model must call it before rendering every screen and render exactly the fields it returns.
- Game balance is exact and tested: a fully honest run costs 87 of 100 patience and stamps with 13 to spare (146 points); an all-evasive run is rejected by stage 4 with 0 points.

Built with [OpenUI](https://www.openui.com): the model writes OpenUI Lang, rendered live by the React renderer; inference runs through OpenUI Gateway on a free model by default.

## Run it

```bash
npm install
npx @openuidev/cli@latest generate-api-key   # signs you in, writes THESYS_API_KEY to .env
npm run dev                                  # http://localhost:3000
```

Then tap a starter permit — houseplant, pet rock, or a Tuesday — and try to survive the Department.

`npm test` checks the game engine against the documented balance (an honest run stamps with 146 points; an all-evasive run is rejected at stage 4).

**Resilience mode:** if OpenUI Cloud storage is unreachable (token mint / conversations API down) while Gateway inference is up, run with `NEXT_PUBLIC_STORAGE_MODE=local ALLOW_LOCAL_THREADS=1 npm run dev`. Threads then live in page memory and `/api/chat` takes history from the request; the agent, Gateway model, and game are identical — only thread persistence changes. Cloud storage stays the default, and the server only accepts browser-supplied history when `ALLOW_LOCAL_THREADS=1` is set explicitly.

## What it uses

- Next.js + LangGraph agent (`src/agent.ts`), OpenUI Cloud Chat Completions via Gateway
- `@openuidev/intelligent-ui-library` component library (spec in `src/generated/spec.json`)
- `src/lib/tools/form-engine.ts` — the deterministic form game engine (the app's own tool)
- Free Gateway model by default (`google/gemini-4-hydrogen-free`); any Gateway model can be picked in the switcher
- OpenUI Gateway web/image search tools (free monthly quota)

## Project layout

| Path | What |
| --- | --- |
| `src/agent.ts` | LangGraph agent: The Impossible Form prompt rules + tools |
| `src/lib/tools/form-engine.ts` | Deterministic game engine (stages, patience, points, verdicts) |
| `src/lib/starters.tsx` | Welcome-screen starter permits |
| `src/components/cloud-chat.tsx` | Agent Interface chat UI |
| `AGENTS.md` | OpenUI guide for coding agents (installed by the scaffold) |

Bootstrapped from the OpenUI CLI scaffold (`npx @openuidev/cli@latest create`). The checked-in spec in `src/generated/spec.json` supplies the library and prompt options to `generateSystemPrompt({ cloud: true, library, promptOptions })`; The Impossible Form's own rules are layered on top in `src/agent.ts`.
