import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurum-ember-test-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.GEMINI_API_KEY = '';

const { default: app } = await import('../server.js');
const { default: db } = await import('../db.js');

let server;
let baseUrl;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('AURUM & EMBER API', () => {
  it('GET /api/health returns service status', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'aurum-ember-api');
  });

  it('GET / serves the luxury frontend HTML', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/html/);
    const html = await res.text();
    assert.match(html, /AURUM/);
    assert.match(html, /Kitchen Pass/);
  });

  it('GET /api/menu returns all 10 seeded items and filters by category', async () => {
    const allRes = await fetch(`${baseUrl}/api/menu`);
    assert.equal(allRes.status, 200);
    const allData = await allRes.json();
    assert.equal(allData.count, 10);

    const beefRes = await fetch(`${baseUrl}/api/menu?category=beef`);
    assert.equal(beefRes.status, 200);
    const beefData = await beefRes.json();
    assert.equal(beefData.count, 1);
    assert.equal(beefData.items[0].id, 'wagyu-truffle');
  });

  it('POST and GET /api/reservations validate input and support case-insensitive lookup', async () => {
    const badRes = await fetch(`${baseUrl}/api/reservations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: 12345,
        email: 'test@example.com',
        phone: '555-0100',
        partySize: 2,
        seatingTier: 'Obsidian Booth',
        reservationTime: '2026-12-09T19:30'
      })
    });
    assert.equal(badRes.status, 400);

    const createRes = await fetch(`${baseUrl}/api/reservations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: 'Camille Laurent',
        email: 'camille@example.com',
        phone: '+1 212 555 0194',
        partySize: 4,
        seatingTier: "Chef's Counter",
        reservationTime: '2026-12-09T19:30'
      })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.match(created.bookingCode, /^AE-[0-9A-F]{6}$/);

    const lookupRes = await fetch(`${baseUrl}/api/reservations/${created.bookingCode.toLowerCase()}`);
    assert.equal(lookupRes.status, 200);
    const found = await lookupRes.json();
    assert.equal(found.guest_name, 'Camille Laurent');
    assert.equal(found.seating_tier, "Chef's Counter");

    const missingRes = await fetch(`${baseUrl}/api/reservations/AE-000000`);
    assert.equal(missingRes.status, 404);
  });

  it('Table rounds auto-increment, feed Kitchen Pass, and transition status', async () => {
    const r1 = await fetch(`${baseUrl}/api/rounds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tableNumber: 'Table 04',
        items: [
          {
            menuItemId: 'wagyu-truffle',
            quantity: 2,
            sauces: ['Black Truffle Sauce'],
            notes: 'Medium-rare'
          }
        ]
      })
    });
    assert.equal(r1.status, 201);
    const r1Body = await r1.json();
    assert.equal(r1Body.roundNumber, 1);

    const r2 = await fetch(`${baseUrl}/api/rounds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tableNumber: 'Table 04',
        items: [{ menuItemId: 'maine-lobster', quantity: 1 }]
      })
    });
    assert.equal(r2.status, 201);
    const r2Body = await r2.json();
    assert.equal(r2Body.roundNumber, 2);

    const feedRes = await fetch(`${baseUrl}/api/rounds?status=pending`);
    assert.equal(feedRes.status, 200);
    const feed = await feedRes.json();
    assert.equal(feed.count, 2);

    const patchRes = await fetch(`${baseUrl}/api/rounds/${r1Body.roundId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'preparing' })
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).status, 'preparing');

    const badPatch = await fetch(`${baseUrl}/api/rounds/${r1Body.roundId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'invalid-status' })
    });
    assert.equal(badPatch.status, 400);

    const tableRes = await fetch(`${baseUrl}/api/rounds/Table%2004`);
    assert.equal(tableRes.status, 200);
    const tableBody = await tableRes.json();
    assert.equal(tableBody.rounds.length, 2);
    const updatedRound = tableBody.rounds.find((r) => r.id === r1Body.roundId);
    assert.equal(updatedRound.status, 'preparing');
    assert.deepEqual(updatedRound.items[0].sauces, ['Black Truffle Sauce']);
  });

  it('POST /api/ai-plating handles null sauces and returns curated fallback when unconfigured', async () => {
    const res = await fetch(`${baseUrl}/api/ai-plating`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        protein: 'Butter-Poached Maine Lobster',
        bun: 'Toasted Golden Brioche',
        side: 'Triple-Cooked Potato Fries',
        sauces: null
      })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.mode, 'fallback');
    assert.equal(body.imageUrl, '/assets/dish-lobster.jpg');
    assert.equal(body.suggestedMenuItemId, 'maine-lobster');
  });
});
