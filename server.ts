import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadUserERPState, saveUserERPState, updateUserSheetsMeta } from './src/db/erpStore.ts';
import type { ERPState } from './src/erp/types.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

app.use(express.json({ limit: '25mb' }));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/erp/state', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const result = await loadUserERPState(uid, email);
    res.json(result);
  } catch (error: unknown) {
    console.error('GET /api/erp/state failed:', error);
    res.status(500).json({ error: 'Unable to load records right now. Please try again later.' });
  }
});

app.put('/api/erp/state', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = req.body as { state?: Partial<ERPState> } | null;
    if (!body || typeof body !== 'object' || !body.state || typeof body.state !== 'object' || Array.isArray(body.state)) {
      res.status(400).json({ error: 'Invalid request payload' });
      return;
    }

    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const saved = await saveUserERPState(uid, email, body.state);
    res.json({ ok: true, state: saved });
  } catch (error: unknown) {
    console.error('PUT /api/erp/state failed:', error);
    res.status(500).json({ error: 'Unable to save records right now. Please try again later.' });
  }
});

app.patch('/api/erp/sheets-meta', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = req.body as { spreadsheetId?: string | null; lastBackupAt?: string | null } | null;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid request payload' });
      return;
    }

    const rawId = body.spreadsheetId;
    if (rawId !== null && rawId !== undefined && (typeof rawId !== 'string' || !/^[a-zA-Z0-9-_]{0,128}$/.test(rawId.trim()))) {
      res.status(400).json({ error: 'Invalid spreadsheet identifier' });
      return;
    }

    const rawDate = body.lastBackupAt;
    if (rawDate !== null && rawDate !== undefined && typeof rawDate !== 'string') {
      res.status(400).json({ error: 'Invalid timestamp' });
      return;
    }

    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const sheetsMeta = await updateUserSheetsMeta(uid, email, rawId ? rawId.trim() : null, rawDate ? rawDate.trim() : null);
    res.json({ ok: true, sheetsMeta });
  } catch (error: unknown) {
    console.error('PATCH /api/erp/sheets-meta failed:', error);
    res.status(500).json({ error: 'Unable to save spreadsheet metadata right now. Please try again later.' });
  }
});

async function startServer() {
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!req.path.startsWith('/api')) {
      next(err);
      return;
    }
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
    const errType = (err as { type?: unknown })?.type;
    if (status === 413 || errType === 'entity.too.large') {
      res.status(413).json({ error: 'Workspace data exceeds the 25MB upload limit.' });
      return;
    }
    if (status === 400 && errType === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    console.error('API middleware error:', err);
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: 'Unable to process request right now. Please try again later.',
    });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
