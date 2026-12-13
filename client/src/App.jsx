import { useEffect, useState } from 'react';
import './App.css';

const DEMO_QUESTIONS = [
  'How much RAM do I have?',
  'What processor does my laptop use?',
  'Is my SSD NVMe?',
  'What GPU do I have?',
  'Can I upgrade my RAM, and how much?',
];

export default function App() {
  const [sessionId] = useState(() => `session-${Date.now()}`);
  const [health, setHealth] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch('http://127.0.0.1:3001/api/health')
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealth({ status: 'backend_unreachable' }));
  }, []);

  async function sendQuestion(text) {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    setMessages((prev) => [...prev, { role: 'user', content: trimmed }]);
    setInput('');
    setLoading(true);

    try {
      const res = await fetch('http://127.0.0.1:3001/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, message: trimmed }),
      });
      const data = await res.json();
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: data.reply || data.error || 'No response received.',
          toolsExecuted: data.toolsExecuted || [],
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: `Network error: ${err.message}`, toolsExecuted: [] },
      ]);
    } finally {
      setLoading(false);
    }
  }

  async function handleReset() {
    await fetch('http://127.0.0.1:3001/api/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
    setMessages([]);
  }

  const isLocalVerified = health?.status === 'ok' && health?.privacy?.localProcessing;

  return (
    <div className="container">
      <header className="header">
        <div>
          <h1>Linux Hardware Q&amp;A Assistant</h1>
          <p className="subtitle">Allow-listed system inspection + local tool-calling LLM</p>
        </div>

        {isLocalVerified && (
          <div className="privacy-card">
            <strong>Local Processing: Enabled</strong>
            <ul>
              <li>AI inference: {health.privacy.aiInference}</li>
              <li>Hardware inspection: {health.privacy.hardwareInspection}</li>
              <li>External API calls: {health.privacy.externalApiCalls}</li>
              <li>Hardware data transmission: {health.privacy.hardwareDataTransmission}</li>
            </ul>
          </div>
        )}
      </header>

      <div className="demo-bar">
        {DEMO_QUESTIONS.map((q) => (
          <button key={q} onClick={() => sendQuestion(q)} disabled={loading}>
            {q}
          </button>
        ))}
        <button className="secondary" onClick={handleReset} disabled={loading}>
          Reset Session
        </button>
      </div>

      <main className="chat-box">
        {messages.length === 0 && (
          <p className="empty-state">
            Ask a hardware question or click one of the 5 demo prompts above. Try follow-ups like
            &ldquo;And what about the GPU?&rdquo;
          </p>
        )}

        {messages.map((m, idx) => (
          <div key={idx} className={`msg ${m.role}`}>
            <div className="msg-label">{m.role === 'user' ? 'You' : 'Assistant'}</div>
            <div className="msg-body">{m.content}</div>
            {m.role === 'assistant' && m.toolsExecuted?.length > 0 && (
              <details className="tool-trace">
                <summary>
                  Tools called ({m.toolsExecuted.map((t) => t.tool).join(', ')})
                </summary>
                <pre>{JSON.stringify(m.toolsExecuted, null, 2)}</pre>
              </details>
            )}
          </div>
        ))}
        {loading && <div className="msg assistant">Inspecting hardware &amp; synthesizing...</div>}
      </main>

      <form
        className="input-row"
        onSubmit={(e) => {
          e.preventDefault();
          sendQuestion(input);
        }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about CPU, RAM, RAM upgrade slots, NVMe SSD, or GPU..."
          disabled={loading}
        />
        <button type="submit" disabled={loading || !input.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}
