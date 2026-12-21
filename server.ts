import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(__dirname, 'data', 'party');
const INDEX_FILE = path.join(DATA_DIR, 'index.json');
const MAX_ITEMS = 120;
const MAX_FILE_BYTES = 45 * 1024 * 1024;
const MAX_FRAMES = 240;

interface PartyRecord {
  id: string;
  title: string;
  creator: string;
  format: 'gif' | 'mp4';
  gifUrl: string | null;
  mp4Url: string | null;
  gifFile: string | null;
  mp4File: string | null;
  width: number;
  height: number;
  frameCount: number;
  durationMs: number;
  likes: number;
  createdAt: number;
  sizeBytes: number;
}

const SAFE_ID_RE = /^[a-f0-9-]{8,64}$/i;
const SAFE_MEDIA_RE = /^[a-f0-9-]{8,64}\.(gif|mp4)$/i;

function isInsideDir(baseDir: string, targetPath: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase + path.sep);
}

function sanitizeText(input: unknown, maxLen: number, fallback: string): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function clampInt(input: unknown, min: number, max: number, fallback: number): number {
  const n = Number(input);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function hasJpegMagic(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function hasGifMagic(buf: Buffer): boolean {
  if (buf.length < 6) return false;
  const sig = buf.subarray(0, 6).toString('ascii');
  return sig === 'GIF87a' || sig === 'GIF89a';
}

function hasMp4Magic(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  return buf.subarray(4, 8).toString('ascii') === 'ftyp';
}

function toPublicItem(rec: PartyRecord) {
  return {
    id: rec.id,
    title: rec.title,
    creator: rec.creator,
    format: rec.format,
    gifUrl: rec.gifUrl,
    mp4Url: rec.mp4Url,
    width: rec.width,
    height: rec.height,
    frameCount: rec.frameCount,
    durationMs: rec.durationMs,
    likes: rec.likes,
    createdAt: rec.createdAt,
    sizeBytes: rec.sizeBytes,
  };
}

let hasFfmpeg = false;
async function checkFfmpeg(): Promise<void> {
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 });
    hasFfmpeg = true;
  } catch {
    hasFfmpeg = false;
  }
}

let partyItems: PartyRecord[] = [];
let persistQueue: Promise<void> = Promise.resolve();

async function ensureDataDir(): Promise<void> {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fsp.readFile(INDEX_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      partyItems = parsed.filter((item): item is PartyRecord => {
        return Boolean(item && typeof item.id === 'string' && SAFE_ID_RE.test(item.id));
      });
      partyItems.sort((a, b) => b.createdAt - a.createdAt);
    }
  } catch {
    partyItems = [];
  }
}

function persistIndex(): Promise<void> {
  persistQueue = persistQueue.then(async () => {
    const tmpFile = path.join(DATA_DIR, `index.${crypto.randomUUID()}.tmp`);
    const snapshot = JSON.stringify(partyItems, null, 2);
    await fsp.writeFile(tmpFile, snapshot, 'utf8');
    await fsp.rename(tmpFile, INDEX_FILE);
  });
  return persistQueue.catch((err) => {
    console.error('Failed to persist party index:', err);
  });
}

// SSE client registry for live GIF Party updates
const sseClients = new Set<express.Response>();

function broadcastPartyEvent(event: string, payload: unknown): void {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch {
      sseClients.delete(res);
    }
  }
}

async function removeFileSafe(filename: string | null): Promise<void> {
  if (!filename || !SAFE_MEDIA_RE.test(filename)) return;
  const fullPath = path.join(DATA_DIR, filename);
  if (!isInsideDir(DATA_DIR, fullPath)) return;
  try {
    await fsp.unlink(fullPath);
  } catch {
    // Ignore if already removed
  }
}

function getLocalLanUrls(port: number): string[] {
  const nets = os.networkInterfaces();
  const urls: string[] = [];
  for (const name of Object.keys(nets)) {
    const entries = nets[name];
    if (!entries) continue;
    for (const net of entries) {
      if (net.family === 'IPv4' && !net.internal) {
        const isPrivateLan =
          net.address.startsWith('192.168.') ||
          net.address.startsWith('10.') ||
          /^172\.(1[6-9]|2\d|3[0-1])\./.test(net.address);
        if (isPrivateLan) {
          urls.push(`http://${net.address}:${port}/party`);
        }
      }
    }
  }
  return urls;
}

const uploadParty = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_BYTES,
    files: 2,
    fieldSize: 64 * 1024,
  },
});

const uploadFrames = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 6 * 1024 * 1024,
    files: MAX_FRAMES,
    fieldSize: 256 * 1024,
  },
});

async function startServer() {
  await Promise.all([ensureDataDir(), checkFfmpeg()]);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/server-info', (_req, res) => {
    res.json({
      hasFfmpeg,
      localUrls: getLocalLanUrls(PORT),
      itemCount: partyItems.length,
    });
  });

  app.get('/api/party/items', (_req, res) => {
    res.json({ items: partyItems.map(toPublicItem) });
  });

  app.get('/api/party/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const initPayload = JSON.stringify({ items: partyItems.map(toPublicItem) });
    res.write(`event: init\ndata: ${initPayload}\n\n`);

    sseClients.add(res);

    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(ping);
        sseClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(ping);
      sseClients.delete(res);
    });
  });

  app.get('/api/party/media/:filename', async (req, res) => {
    const filename = req.params.filename;
    if (!SAFE_MEDIA_RE.test(filename)) {
      res.status(400).json({ error: 'Invalid media filename' });
      return;
    }
    const fullPath = path.join(DATA_DIR, filename);
    if (!isInsideDir(DATA_DIR, fullPath)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const ext = path.extname(filename).toLowerCase();
    res.setHeader('Content-Type', ext === '.mp4' ? 'video/mp4' : 'image/gif');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(fullPath);
  });

  app.post(
    '/api/party/items',
    uploadParty.fields([
      { name: 'gif', maxCount: 1 },
      { name: 'mp4', maxCount: 1 },
    ]),
    async (req, res) => {
      try {
        const files = req.files as Record<string, Express.Multer.File[]> | undefined;
        const gifFile = files?.gif?.[0] ?? null;
        const mp4File = files?.mp4?.[0] ?? null;

        if (!gifFile && !mp4File) {
          res.status(400).json({ error: 'Please provide a GIF or MP4 animation file.' });
          return;
        }
        if (gifFile && !hasGifMagic(gifFile.buffer)) {
          res.status(400).json({ error: 'Uploaded GIF file is invalid.' });
          return;
        }
        if (mp4File && !hasMp4Magic(mp4File.buffer)) {
          res.status(400).json({ error: 'Uploaded MP4 file is invalid.' });
          return;
        }

        const id = crypto.randomUUID();
        let gifFilename: string | null = null;
        let mp4Filename: string | null = null;
        let sizeBytes = 0;

        if (gifFile) {
          gifFilename = `${id}.gif`;
          const target = path.join(DATA_DIR, gifFilename);
          if (!isInsideDir(DATA_DIR, target)) throw new Error('Invalid destination');
          await fsp.writeFile(target, gifFile.buffer);
          sizeBytes += gifFile.buffer.length;
        }
        if (mp4File) {
          mp4Filename = `${id}.mp4`;
          const target = path.join(DATA_DIR, mp4Filename);
          if (!isInsideDir(DATA_DIR, target)) throw new Error('Invalid destination');
          await fsp.writeFile(target, mp4File.buffer);
          sizeBytes += mp4File.buffer.length;
        }

        const record: PartyRecord = {
          id,
          title: sanitizeText(req.body?.title, 60, `Stop-Motion #${partyItems.length + 1}`),
          creator: sanitizeText(req.body?.creator, 40, 'Guest Animator'),
          format: gifFilename ? 'gif' : 'mp4',
          gifUrl: gifFilename ? `/api/party/media/${gifFilename}` : null,
          mp4Url: mp4Filename ? `/api/party/media/${mp4Filename}` : null,
          gifFile: gifFilename,
          mp4File: mp4Filename,
          width: clampInt(req.body?.width, 64, 1920, 480),
          height: clampInt(req.body?.height, 64, 1920, 480),
          frameCount: clampInt(req.body?.frameCount, 1, 1000, 1),
          durationMs: clampInt(req.body?.durationMs, 100, 600000, 1000),
          likes: 0,
          createdAt: Date.now(),
          sizeBytes,
        };

        partyItems.unshift(record);

        // Enforce rolling gallery cap so disk stays tidy during long events
        while (partyItems.length > MAX_ITEMS) {
          const evicted = partyItems.pop();
          if (evicted) {
            await removeFileSafe(evicted.gifFile);
            await removeFileSafe(evicted.mp4File);
          }
        }

        await persistIndex();

        const pub = toPublicItem(record);
        broadcastPartyEvent('item:created', pub);
        res.status(201).json({ item: pub });
      } catch (err) {
        console.error('Party upload failed:', err);
        res.status(500).json({ error: 'Could not save animation to the party wall.' });
      }
    }
  );

  app.post('/api/party/items/:id/like', async (req, res) => {
    const id = req.params.id;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid item id' });
      return;
    }
    const found = partyItems.find((item) => item.id === id);
    if (!found) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    found.likes += 1;
    await persistIndex();
    broadcastPartyEvent('item:liked', { id: found.id, likes: found.likes });
    res.json({ id: found.id, likes: found.likes });
  });

  app.delete('/api/party/items/:id', async (req, res) => {
    const id = req.params.id;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid item id' });
      return;
    }
    const idx = partyItems.findIndex((item) => item.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const [removed] = partyItems.splice(idx, 1);
    await removeFileSafe(removed.gifFile);
    await removeFileSafe(removed.mp4File);
    await persistIndex();
    broadcastPartyEvent('item:deleted', { id: removed.id });
    res.json({ ok: true, id: removed.id });
  });

  // Server-side universal H.264 MP4 encoder using ffmpeg (ensures Android + iOS Safari playback)
  app.post('/api/export/mp4', uploadFrames.array('frames', MAX_FRAMES), async (req, res) => {
    if (!hasFfmpeg) {
      res.status(503).json({ error: 'MP4 encoder is unavailable on this server.' });
      return;
    }

    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: 'No frames received.' });
      return;
    }

    let durations: number[] = [];
    try {
      const parsed = JSON.parse(String(req.body?.durations ?? '[]'));
      if (Array.isArray(parsed)) {
        durations = parsed.map((d) => clampInt(d, 30, 10000, 125));
      }
    } catch {
      res.status(400).json({ error: 'Invalid frame durations.' });
      return;
    }

    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'gifparty-mp4-'));
    try {
      const lines: string[] = ['ffconcat version 1.0'];
      let lastValidFile = '';

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (!hasJpegMagic(f.buffer)) {
          res.status(400).json({ error: `Frame ${i + 1} is not a valid JPEG.` });
          return;
        }
        const name = `frame_${String(i).padStart(4, '0')}.jpg`;
        const filePath = path.join(tmpDir, name);
        if (!isInsideDir(tmpDir, filePath)) throw new Error('Invalid temp frame path');
        await fsp.writeFile(filePath, f.buffer);

        const sec = Math.max(0.03, Math.min(10, (durations[i] ?? 125) / 1000));
        lines.push(`file '${name}'`);
        lines.push(`duration ${sec.toFixed(4)}`);
        lastValidFile = name;
      }

      // Concat demuxer requires repeating the final frame so its duration is respected
      if (lastValidFile) {
        lines.push(`file '${lastValidFile}'`);
      }

      const listPath = path.join(tmpDir, 'frames.ffconcat');
      const outputPath = path.join(tmpDir, 'output.mp4');
      await fsp.writeFile(listPath, lines.join('\n') + '\n', 'utf8');

      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          listPath,
          '-vf',
          'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
          '-vsync',
          'vfr',
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '21',
          '-movflags',
          '+faststart',
          '-an',
          outputPath,
        ],
        { timeout: 120000 }
      );

      const mp4Buffer = await fsp.readFile(outputPath);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(mp4Buffer.length));
      res.setHeader('Content-Disposition', 'attachment; filename="gifparty.mp4"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(mp4Buffer);
    } catch (err) {
      console.error('ffmpeg MP4 export failed:', err);
      res.status(500).json({ error: 'MP4 encoding failed. Try lowering the resolution or frame count.' });
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // JSON 404 catch-all so unmatched /api/* routes never fall back to index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // JSON error handler for multer upload limits and unexpected API errors
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'code' in err) {
      const code = String((err as { code?: unknown }).code);
      if (code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Animation file is too large. Try a smaller size (480px) or fewer frames.' });
        return;
      }
      if (code === 'LIMIT_FILE_COUNT' || code === 'LIMIT_UNEXPECTED_FILE' || code === 'LIMIT_FIELD_VALUE') {
        res.status(400).json({ error: 'Too many frames or fields uploaded. Try fewer frames.' });
        return;
      }
    }
    if (req.path.startsWith('/api')) {
      console.error('API error:', err);
      res.status(500).json({ error: 'Server error while processing the request.' });
      return;
    }
    next(err);
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        hmr: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`GifParty.xyz server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start GifParty.xyz server:', err);
  process.exit(1);
});
