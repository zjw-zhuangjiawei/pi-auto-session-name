/**
 * Auto-name sessions:
 * - On the first settled turn when the session has no name.
 * - On `/name` with no argument (regenerates from the conversation).
 * Never overwrites a name set via `/name <name>` or `--name`.
 */
import { CustomEditor, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";

const attempted = new Set<string>();
const MAX_NAME = 40;

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b): b is { type: "text"; text: string } => b?.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n");
}

function firstUserText(ctx: ExtensionContext): string | undefined {
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type !== "message" || entry.message.role !== "user") continue;
    const text = textOf(entry.message.content);
    if (text.trim()) return text.trim().slice(0, 500);
  }
  return undefined;
}

function conversationText(ctx: ExtensionContext): string | undefined {
  const parts: string[] = [];
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type !== "message") continue;
    const role = entry.message.role;
    if (role !== "user" && role !== "assistant") continue;
    const text = textOf(entry.message.content).trim();
    if (text) parts.push(`${role}: ${text.slice(0, 500)}`);
  }
  const joined = parts.join("\n").trim();
  return joined ? joined.slice(-1500) : undefined;
}

async function generateName(text: string, ctx: ExtensionContext): Promise<string | undefined> {
  const model = ctx.model ?? ctx.modelRegistry.getAvailable()[0];
  if (!model || !ctx.modelRegistry.hasConfiguredAuth(model)) return undefined;

  const response = await ctx.modelRegistry.complete(model, {
    systemPrompt:
      "给对话生成一个简短的会话标题。只输出标题本身，不要引号、句号或解释，不超过 12 个汉字或 6 个英文单词。",
    messages: [{ role: "user", content: [{ type: "text", text }], timestamp: Date.now() }],
  });

  const raw = response.content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text)
    .join(" ");

  const line = raw.split("\n").map((s) => s.trim()).find(Boolean) ?? "";
  const cleaned = line.replace(/^["'“”《》【】\s]+|["'“”《》【】。.!！\s]+$/g, "").slice(0, MAX_NAME);
  return cleaned || undefined;
}

export default function (pi: ExtensionAPI) {
  let latestCtx: ExtensionContext | undefined;

  pi.on("session_start", async (_event, ctx) => {
    latestCtx = ctx;
    if (ctx.mode !== "tui") return;

    const previous = ctx.ui.getEditorComponent();
    ctx.ui.setEditorComponent((tui, theme, keybindings) => {
      const editor = previous ? previous(tui, theme, keybindings) : new CustomEditor(tui, theme, keybindings);
      let submit: ((text: string) => void) | undefined;

      // Intercept the submit handler wired by the TUI so bare `/name` never reaches the built-in handler.
      Object.defineProperty(editor, "onSubmit", {
        configurable: true,
        get: () => submit,
        set: (fn: (text: string) => void) => {
          submit = (text: string) => {
            if (text.trim() !== "/name") {
              fn(text);
              return;
            }
            editor.setText("");
            const currentCtx = latestCtx ?? ctx;
            const conversation = conversationText(currentCtx) ?? firstUserText(currentCtx);
            if (!conversation) {
              currentCtx.ui.notify("No conversation to name yet", "warning");
              return;
            }
            void (async () => {
              try {
                const name = await generateName(conversation, currentCtx);
                if (!name) {
                  currentCtx.ui.notify("Failed to generate session name", "warning");
                  return;
                }
                pi.setSessionName(name);
                currentCtx.ui.notify(`Session named: ${name}`, "info");
              } catch (error) {
                currentCtx.ui.notify(
                  `Failed to generate session name: ${error instanceof Error ? error.message : String(error)}`,
                  "warning",
                );
              }
            })();
          };
        },
      });
      return editor;
    });
  });

  // Keep a fresh context (model may change after session_start).
  pi.on("input", async (_event, ctx) => {
    latestCtx = ctx;
  });
  pi.on("model_select", async (_event, ctx) => {
    latestCtx = ctx;
  });

  pi.on("agent_settled", async (_event, ctx) => {
    latestCtx = ctx;
    if (pi.getSessionName()) return;
    const sessionId = ctx.sessionManager.getSessionId();
    if (attempted.has(sessionId)) return;
    attempted.add(sessionId);

    const text = firstUserText(ctx);
    if (!text) return;

    try {
      const name = await generateName(text, ctx);
      if (name && !pi.getSessionName()) pi.setSessionName(name);
    } catch {
      // silent: auto-naming must never break a turn
    }
  });
}
