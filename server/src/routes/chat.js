import { Router } from 'express';
import { Ollama } from 'ollama';
import { handleChatTurn, resetSession } from '../agent/chatEngine.js';

const OLLAMA_HOST =
  process.env.OLLAMA_HOST || process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434';
const ollama = new Ollama({ host: OLLAMA_HOST });

export function createApiRouter(getCapabilities) {
  const router = Router();

  router.get('/health', async (_req, res) => {
    try {
      const tags = await ollama.list();
      res.json({
        status: 'ok',
        ollamaHost: OLLAMA_HOST,
        privacy: {
          localProcessing: true,
          aiInference: `Local Ollama (${OLLAMA_HOST})`,
          hardwareInspection: 'Local host machine (read-only allow-list)',
          externalApiCalls: 'None',
          hardwareDataTransmission: 'None',
        },
        availableModels: (tags.models || []).map((m) => m.name),
        capabilities: getCapabilities(),
      });
    } catch (err) {
      res.status(503).json({
        status: 'ollama_unreachable',
        ollamaHost: OLLAMA_HOST,
        error: `Local Ollama service is not reachable at ${OLLAMA_HOST}.`,
        details: err.message,
      });
    }
  });

  router.post('/chat', async (req, res) => {
    const { sessionId = 'default-session', message, model } = req.body || {};
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'A non-empty message string is required.' });
    }

    try {
      const result = await handleChatTurn({
        sessionId: String(sessionId).slice(0, 64),
        userMessage: message.trim(),
        capabilities: getCapabilities(),
        model: model || undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: 'Failed to process hardware query with local Ollama.',
        details: err.message,
      });
    }
  });

  router.post('/reset', (req, res) => {
    const { sessionId = 'default-session' } = req.body || {};
    resetSession(String(sessionId));
    res.json({ reset: true });
  });

  return router;
}
