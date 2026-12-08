# Buffet-Luxury (AURUM & EMBER)

Full-stack luxury all-you-can-eat burger tasting house (Node.js 22 built-in HTTP + `node:sqlite` + Vanilla HTML/CSS/JS frontend).

## Setup & Run
1. Copy `.env.example` to `.env` and optionally add your `GEMINI_API_KEY` for live Imagen rendering (a curated studio preview fallback is used automatically when unset).
2. Start the server (zero external runtime dependencies on Node.js 22+):
   ```bash
   npm start
   ```
3. Run the automated API integration tests:
   ```bash
   npm test
   ```
4. Open `http://localhost:3000`.
