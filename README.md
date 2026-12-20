# iwroteit

Paste something you wrote, answer a few quick questions about how you write, and get it back sounding like you.

Live at [iwroteit.vercel.app](https://iwroteit.vercel.app).

## Files

- `index.html` is the whole site: the voice quiz, the rewrite screen and your history (saved in your browser only).
- `api/rewrite.js` is the Vercel function that talks to the AI, so the key never reaches the browser.
- `creator-egg.js` is the "Made by" credit.

## Setting it up on Vercel

Add one AI key under Project → Settings → Environment Variables. The site uses the first one it finds:

- `GEMINI_API_KEY` (free, from aistudio.google.com). This is the one I use.
- `GROQ_API_KEY` (free backup, from console.groq.com)
- `ANTHROPIC_API_KEY` (paid)

Optional:

- `APP_PASSWORD` locks the site so only you can use your key.
- `MODEL` picks a different model.
