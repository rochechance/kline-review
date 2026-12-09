# KLineReview

Static K-line replay site hosted on GitHub Pages. No backend server required.

- Frontend: React + TypeScript + Vite (`frontend/`)
- Market data: Parquet files in `data/parquet/`, decoded in the browser.
  Currently included: `ES.parquet` only. Add more `<SYMBOL>.parquet` files
  to that folder and push; the symbol list is generated at build time.
- Trade records and account state are stored in the browser's localStorage
  (per device, not synced).
- Deployment: pushing to `main` triggers `.github/workflows/deploy-pages.yml`,
  which builds the frontend in static mode and publishes to GitHub Pages.

Local preview:

```bash
cd frontend
npm ci
VITE_STATIC_MODE=true VITE_BASE_PATH="./" npm run build
npx vite preview
```
