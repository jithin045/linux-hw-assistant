import { Ollama } from 'ollama';
import { TOOL_DEFINITIONS, executeValidatedTool } from '../tools/registry.js';

const OLLAMA_HOST =
  process.env.OLLAMA_HOST || process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434';
const DEFAULT_MODEL = process.env.OLLAMA_MODEL || 'qwen2.5:3b';

const ollama = new Ollama({ host: OLLAMA_HOST });
const sessions = new Map();

function buildSystemPrompt(capabilities, cachedHardware) {
  const compactCaps = {
    platform: capabilities?.platform,
    arch: capabilities?.arch,
    dmidecodeAccess: capabilities?.dmidecodeAccess,
    utilities: capabilities?.utilities,
  };

  return `You are a local Linux Hardware Q&A Assistant.
Rules:
- Only state facts where field status === "success" and value is non-null.
- If status is "permission_denied", "tool_missing", or "unsupported", state that it cannot be verified and mention the reason/source.
- For RAM upgrades, only recommend an upgrade if upgrade_analysis.compatibility_confirmed === true; otherwise state that upgrade compatibility cannot be confirmed.
- Be concise and cite exact units.

Capabilities: ${JSON.stringify(compactCaps)}
Session Cache: ${JSON.stringify(cachedHardware)}`;
}

export async function handleChatTurn({
  sessionId,
  userMessage,
  capabilities,
  model = DEFAULT_MODEL,
}) {
  const turnStart = Date.now();
  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, { messages: [], cachedHardware: {} });
  }
  const session = sessions.get(sessionId);

  session.messages.push({ role: 'user', content: userMessage });

  // Keep only the last 6 messages to keep prompt evaluation fast
  if (session.messages.length > 6) {
    session.messages = session.messages.slice(-6);
  }

  const toolsExecuted = [];
  const MAX_TOOL_ROUNDS = 3;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const llmStart = Date.now();
    const conversation = [
      { role: 'system', content: buildSystemPrompt(capabilities, session.cachedHardware) },
      ...session.messages,
    ];

    const response = await ollama.chat({
      model,
      messages: conversation,
      tools: TOOL_DEFINITIONS,
      options: {
        temperature: 0.1,
        num_ctx: 2048,
        num_predict: 160,
      },
    });
    console.log(`[timing] round=${round + 1} ollama.chat took ${Date.now() - llmStart}ms`);

    const assistantMsg = response.message;
    session.messages.push(assistantMsg);
    if (session.messages.length > 6) {
      session.messages = session.messages.slice(-6);
    }

    const toolCalls = assistantMsg.tool_calls || [];
    if (toolCalls.length === 0) {
      console.log(`[timing] total turn took ${Date.now() - turnStart}ms`);
      return {
        reply: assistantMsg.content,
        toolsExecuted,
        cachedHardware: session.cachedHardware,
      };
    }

    for (const call of toolCalls) {
      const toolName = call?.function?.name;
      const toolStart = Date.now();
      const toolOutput = await executeValidatedTool(toolName);
      console.log(`[timing] tool=${toolName} took ${Date.now() - toolStart}ms`);

      session.cachedHardware[toolName] = toolOutput;
      toolsExecuted.push({
        tool: toolName,
        output: toolOutput,
      });

      session.messages.push({
        role: 'tool',
        tool_name: toolName,
        content: JSON.stringify(toolOutput),
      });
    }
  }

  console.log(`[timing] total turn (max rounds) took ${Date.now() - turnStart}ms`);
  return {
    reply: 'I reached the maximum tool inspection rounds without completing a final answer.',
    toolsExecuted,
    cachedHardware: session.cachedHardware,
  };
}

export function resetSession(sessionId) {
  sessions.delete(sessionId);
}
