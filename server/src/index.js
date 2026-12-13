import express from 'express';
import cors from 'cors';
import { discoverSystemCapabilities } from './tools/allowlist.js';
import { createApiRouter } from './routes/chat.js';

const PORT = Number(process.env.PORT || 3001);
const HOST = '127.0.0.1';

const app = express();
app.use(cors({ origin: ['http://localhost:5173', 'http://127.0.0.1:5173'] }));
app.use(express.json({ limit: '32kb' }));

const capabilities = await discoverSystemCapabilities();
app.use('/api', createApiRouter(() => capabilities));

app.listen(PORT, HOST, () => {
  console.log(`Local Hardware Assistant API listening at http://${HOST}:${PORT}`);
  console.log('Discovered host capabilities:', JSON.stringify(capabilities));
});
