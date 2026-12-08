import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import db from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

// Load local .env without external dependencies (preserves already-set env vars)
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

const PORT = Number(process.env.PORT || 3000);
const MAX_BODY_BYTES = 1024 * 1024;
const ALLOWED_ROUND_STATUSES = ['pending', 'preparing', 'served', 'cancelled'];
const ALLOWED_SEATING_TIERS = ['Obsidian Booth', "Chef's Counter", 'Gold Vault Private'];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

const getRoundItemsStmt = db.prepare(`
  SELECT ri.id, ri.menu_item_id, ri.quantity, ri.sauces_json, ri.notes, m.name, m.category
  FROM round_items ri
  JOIN menu_items m ON m.id = ri.menu_item_id
  WHERE ri.round_id = ?
`);

function hydrateRounds(rounds) {
  return rounds.map((round) => ({
    ...round,
    items: getRoundItemsStmt.all(round.id).map((item) => {
      let sauces = [];
      try {
        const parsed = JSON.parse(item.sauces_json || '[]');
        sauces = Array.isArray(parsed) ? parsed : [];
      } catch {
        sauces = [];
      }
      return {
        ...item,
        sauces
      };
    })
  }));
}

function buildFallbackPlating({ protein, bun, side, sauces, prompt, reason }) {
  const normalized = String(protein || '').toLowerCase();
  let imageUrl = '/assets/hero-wagyu.jpg';
  let suggestedMenuItemId = 'wagyu-truffle';
  let chefNote = 'Seared over Japanese binchotan charcoal, resting on warm obsidian slate with shaved Périgord truffle.';

  if (normalized.includes('lobster')) {
    imageUrl = '/assets/dish-lobster.jpg';
    suggestedMenuItemId = 'maine-lobster';
    chefNote = 'Gentle butter-poach glazed with Meyer lemon-garlic aioli and finished with crisp shallots.';
  } else if (normalized.includes('chicken')) {
    imageUrl = '/assets/dish-chicken.jpg';
    suggestedMenuItemId = 'buttermilk-chicken';
    chefNote = 'Double-dredged buttermilk crust balanced with Calabrian chili heat and house bread-and-butter pickles.';
  }

  return {
    mode: 'fallback',
    imageUrl,
    image: imageUrl,
    prompt,
    suggestedMenuItemId,
    composition: {
      protein,
      bun,
      side,
      sauces
    },
    note: reason || 'Curated studio composition preview (configure GEMINI_API_KEY in .env for live Imagen rendering).',
    chefNote
  };
}

function applySecurityAndCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON request body.'), { statusCode: 400 }));
      }
    });

    req.on('error', reject);
  });
}

function serveStaticFile(reqPath, res) {
  const safeRelative = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, safeRelative);

  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  let target = resolved;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, 'index.html');
  }

  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const data = fs.readFileSync(target);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': data.length
  });
  res.end(data);
}

async function handleRequest(req, res) {
  applySecurityAndCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    // --- HEALTH CHECK ---
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { status: 'ok', service: 'aurum-ember-api' });
    }

    // --- MENU ---
    if (req.method === 'GET' && pathname === '/api/menu') {
      const category = url.searchParams.get('category');
      const items = category
        ? db.prepare('SELECT * FROM menu_items WHERE available = 1 AND category = ?').all(category)
        : db.prepare('SELECT * FROM menu_items WHERE available = 1').all();
      return sendJson(res, 200, { count: items.length, items });
    }

    // --- RESERVATIONS ---
    if (req.method === 'POST' && pathname === '/api/reservations') {
      const body = await readJsonBody(req);
      const { guestName, email, phone, partySize, seatingTier, reservationTime } = body ?? {};

      if (
        typeof guestName !== 'string' ||
        typeof email !== 'string' ||
        typeof phone !== 'string' ||
        typeof seatingTier !== 'string' ||
        typeof reservationTime !== 'string' ||
        !guestName.trim() ||
        !email.trim() ||
        !phone.trim() ||
        !seatingTier.trim() ||
        !reservationTime.trim()
      ) {
        return sendJson(res, 400, { error: 'All reservation fields are required.' });
      }

      const parsedPartySize = Number(partySize);
      if (!Number.isInteger(parsedPartySize) || parsedPartySize < 1 || parsedPartySize > 12) {
        return sendJson(res, 400, { error: 'Party size must be a whole number between 1 and 12.' });
      }

      if (!ALLOWED_SEATING_TIERS.includes(seatingTier.trim())) {
        return sendJson(res, 400, { error: `Seating tier must be one of: ${ALLOWED_SEATING_TIERS.join(', ')}` });
      }

      const bookingCode = `AE-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      try {
        const stmt = db.prepare(`
          INSERT INTO reservations (booking_code, guest_name, email, phone, party_size, seating_tier, reservation_time)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        const result = stmt.run(
          bookingCode,
          guestName.trim(),
          email.trim(),
          phone.trim(),
          parsedPartySize,
          seatingTier.trim(),
          reservationTime.trim()
        );

        return sendJson(res, 201, {
          id: Number(result.lastInsertRowid),
          bookingCode,
          guestName: guestName.trim(),
          partySize: parsedPartySize,
          seatingTier: seatingTier.trim(),
          reservationTime: reservationTime.trim(),
          status: 'confirmed'
        });
      } catch (err) {
        return sendJson(res, 400, { error: 'Invalid reservation parameters.', details: err.message });
      }
    }

    const reservationMatch = req.method === 'GET' && pathname.match(/^\/api\/reservations\/([^/]+)$/);
    if (reservationMatch) {
      const code = decodeURIComponent(reservationMatch[1]).trim().toUpperCase();
      const reservation = db
        .prepare('SELECT * FROM reservations WHERE booking_code = ?')
        .get(code);

      if (!reservation) {
        return sendJson(res, 404, { error: 'Reservation not found.' });
      }
      return sendJson(res, 200, reservation);
    }

    // --- TABLE ROUNDS ---
    if (req.method === 'POST' && pathname === '/api/rounds') {
      const body = await readJsonBody(req);
      const { tableNumber, items } = body ?? {};
      const cleanTable = typeof tableNumber === 'string' || typeof tableNumber === 'number'
        ? String(tableNumber).trim()
        : '';

      if (!cleanTable || !Array.isArray(items) || items.length === 0) {
        return sendJson(res, 400, { error: 'tableNumber and a non-empty items array are required.' });
      }

      for (const item of items) {
        if (!item || typeof item.menuItemId !== 'string' || !item.menuItemId.trim()) {
          return sendJson(res, 400, { error: 'Each item must include a valid menuItemId.' });
        }
        const qty = Number(item.quantity ?? 1);
        if (!Number.isInteger(qty) || qty <= 0) {
          return sendJson(res, 400, { error: 'Each item quantity must be a positive whole number.' });
        }
      }

      db.exec('BEGIN');
      try {
        const last = db
          .prepare('SELECT MAX(round_number) AS maxRound FROM table_rounds WHERE table_number = ?')
          .get(cleanTable);

        const nextRound = (last?.maxRound || 0) + 1;

        const roundResult = db
          .prepare('INSERT INTO table_rounds (table_number, round_number) VALUES (?, ?)')
          .run(cleanTable, nextRound);

        const roundId = Number(roundResult.lastInsertRowid);
        const insertItem = db.prepare(`
          INSERT INTO round_items (round_id, menu_item_id, quantity, sauces_json, notes)
          VALUES (?, ?, ?, ?, ?)
        `);

        for (const item of items) {
          const sauces = Array.isArray(item.sauces)
            ? item.sauces.map((s) => String(s).trim()).filter(Boolean)
            : [];
          const notes = typeof item.notes === 'string' ? item.notes.trim() : '';
          insertItem.run(
            roundId,
            item.menuItemId.trim(),
            Number(item.quantity ?? 1),
            JSON.stringify(sauces),
            notes
          );
        }

        db.exec('COMMIT');
        return sendJson(res, 201, { roundId, roundNumber: nextRound, tableNumber: cleanTable, status: 'pending' });
      } catch (err) {
        db.exec('ROLLBACK');
        return sendJson(res, 400, { error: 'Failed to submit table round.', details: err.message });
      }
    }

    // Cross-table feed for Kitchen Pass staff view
    if (req.method === 'GET' && pathname === '/api/rounds') {
      const rawStatus = (url.searchParams.get('status') || '').trim();
      let rounds;

      if (rawStatus) {
        const requestedStatuses = rawStatus.split(',').map((s) => s.trim()).filter(Boolean);
        const invalid = requestedStatuses.filter((s) => !ALLOWED_ROUND_STATUSES.includes(s));
        if (invalid.length > 0 || requestedStatuses.length === 0) {
          return sendJson(res, 400, {
            error: `Status filter must contain values from: ${ALLOWED_ROUND_STATUSES.join(', ')}`
          });
        }
        const placeholders = requestedStatuses.map(() => '?').join(', ');
        rounds = db
          .prepare(`SELECT * FROM table_rounds WHERE status IN (${placeholders}) ORDER BY created_at DESC, id DESC`)
          .all(...requestedStatuses);
      } else {
        rounds = db
          .prepare('SELECT * FROM table_rounds ORDER BY created_at DESC, id DESC')
          .all();
      }

      const hydrated = hydrateRounds(rounds);
      return sendJson(res, 200, { count: hydrated.length, rounds: hydrated });
    }

    const roundPatchMatch = req.method === 'PATCH' && pathname.match(/^\/api\/rounds\/([^/]+)\/status$/);
    if (roundPatchMatch) {
      const body = await readJsonBody(req);
      const { status } = body ?? {};
      const roundId = Number(roundPatchMatch[1]);

      if (!ALLOWED_ROUND_STATUSES.includes(status)) {
        return sendJson(res, 400, { error: `Status must be one of: ${ALLOWED_ROUND_STATUSES.join(', ')}` });
      }

      const result = db
        .prepare('UPDATE table_rounds SET status = ? WHERE id = ?')
        .run(status, roundId);

      if (result.changes === 0) {
        return sendJson(res, 404, { error: 'Round not found.' });
      }

      return sendJson(res, 200, { id: roundId, status });
    }

    const tableRoundsMatch = req.method === 'GET' && pathname.match(/^\/api\/rounds\/([^/]+)$/);
    if (tableRoundsMatch) {
      const tableNumber = decodeURIComponent(tableRoundsMatch[1]).trim();
      const rounds = db
        .prepare('SELECT * FROM table_rounds WHERE table_number = ? ORDER BY round_number DESC')
        .all(tableNumber);

      return sendJson(res, 200, { tableNumber, rounds: hydrateRounds(rounds) });
    }

    // --- AI PLATING STUDIO PROXY ---
    if (req.method === 'POST' && pathname === '/api/ai-plating') {
      const body = await readJsonBody(req);
      const protein = typeof body.protein === 'string' && body.protein.trim()
        ? body.protein.trim()
        : 'A5 Wagyu Beef';
      const bun = typeof body.bun === 'string' && body.bun.trim()
        ? body.bun.trim()
        : 'Toasted Brioche';
      const side = typeof body.side === 'string' && body.side.trim()
        ? body.side.trim()
        : 'Triple-Cooked Potato Fries';
      const sauces = Array.isArray(body.sauces)
        ? body.sauces.map((s) => String(s).trim()).filter(Boolean)
        : [];

      const strict = url.searchParams.get('strict') === 'true';
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      const hasLiveKey = Boolean(apiKey) && apiKey !== 'your_api_key_here';

      const prompt = `Ultra-luxury dark moody fine-dining food photography of a ${protein} burger on a ${bun} bun, served with ${side} and ramekins of ${sauces.join(', ') || 'black truffle sauce'}. Matte black obsidian slate plate, subtle metallic gold accents, dramatic rim lighting, 8k editorial shot.`;

      if (!hasLiveKey) {
        if (strict) {
          return sendJson(res, 503, { error: 'GEMINI_API_KEY is not configured on the server.' });
        }
        return sendJson(res, 200, buildFallbackPlating({ protein, bun, side, sauces, prompt }));
      }

      const models = ['imagen-3.0-generate-002', 'imagen-3.0-generate-001'];
      let lastError = 'Image generation failed.';

      for (const model of models) {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:predict?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              instances: [{ prompt }],
              parameters: { sampleCount: 1, aspectRatio: '16:9' }
            })
          }
        );

        const data = await response.json().catch(() => ({}));
        if (response.ok) {
          const base64Image = data.predictions?.[0]?.bytesBase64Encoded;
          if (base64Image) {
            return sendJson(res, 200, {
              mode: 'live',
              image: `data:image/png;base64,${base64Image}`,
              imageUrl: `data:image/png;base64,${base64Image}`,
              prompt,
              composition: { protein, bun, side, sauces }
            });
          }
        }

        lastError = data.error?.message || `HTTP ${response.status}`;
        if (response.status !== 404) {
          break;
        }
      }

      if (strict) {
        return sendJson(res, 502, { error: lastError });
      }

      return sendJson(
        res,
        200,
        buildFallbackPlating({
          protein,
          bun,
          side,
          sauces,
          prompt,
          reason: `Live Imagen unavailable (${lastError}); displaying curated studio plating preview.`
        })
      );
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'API endpoint not found.' });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveStaticFile(pathname, res);
    }

    sendJson(res, 405, { error: 'Method not allowed.' });
  } catch (err) {
    const code = err.statusCode || 500;
    sendJson(res, code, { error: err.message || 'Internal server error.' });
  }
}

const app = {
  listen(port, host, callback) {
    const server = http.createServer((req, res) => {
      handleRequest(req, res);
    });
    return server.listen(port, host, callback);
  }
};

const isDirectExecution = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectExecution) {
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`AURUM & EMBER backend running on http://localhost:${PORT}`);
  });
}

export default app;
