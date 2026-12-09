/// <reference types="vitest" />
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { parquetMetadata, parquetRead } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PARQUET_DIR = path.resolve(__dirname, '../data/parquet');
const EXCLUDED_SYMBOLS = new Set(['ZN', 'ZB', 'ZF', 'ZT', 'TN', 'UB']);
const SUPPORTED_RESOLUTIONS = ['5m', '15m', '30m', '1h', '2h', '4h', '1d', '1w'];

interface StaticSymbolMeta {
  symbol: string;
  min_ts: number;
  max_ts: number;
  total_bars: number;
  resolutions: string[];
}

async function generateSymbolsManifest(parquetDir: string): Promise<StaticSymbolMeta[]> {
  if (!fs.existsSync(parquetDir)) return [];
  const files = fs.readdirSync(parquetDir).filter((f) => f.endsWith('.parquet')).sort();
  const symbols: StaticSymbolMeta[] = [];

  for (const file of files) {
    const rawSymbol = file.replace(/\.parquet$/i, '').toUpperCase();
    const normKey = rawSymbol.replace(/[^A-Za-z0-9_]/g, '').toUpperCase();
    if (!normKey || EXCLUDED_SYMBOLS.has(rawSymbol) || EXCLUDED_SYMBOLS.has(normKey)) {
      continue;
    }

    const buf = fs.readFileSync(path.join(parquetDir, file));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const meta = parquetMetadata(ab);
    const totalBars = Number(meta.num_rows);
    if (!totalBars || totalBars <= 0) continue;

    let minTs: number | null = null;
    let maxTs: number | null = null;
    for (const rg of meta.row_groups) {
      const tsCol = rg.columns.find((c) => c.meta_data?.path_in_schema?.includes('ts'));
      const stats = tsCol?.meta_data?.statistics;
      if (stats && stats.min_value !== undefined && stats.max_value !== undefined) {
        const lo = Number(stats.min_value);
        const hi = Number(stats.max_value);
        if (Number.isFinite(lo) && (minTs === null || lo < minTs)) minTs = lo;
        if (Number.isFinite(hi) && (maxTs === null || hi > maxTs)) maxTs = hi;
      }
    }

    if (minTs === null || maxTs === null) {
      const firstRows: unknown[][] = [];
      const lastRows: unknown[][] = [];
      await parquetRead({
        file: ab,
        compressors,
        columns: ['ts'],
        rowStart: 0,
        rowEnd: 1,
        onComplete: (rows) => firstRows.push(...rows),
      });
      await parquetRead({
        file: ab,
        compressors,
        columns: ['ts'],
        rowStart: totalBars - 1,
        rowEnd: totalBars,
        onComplete: (rows) => lastRows.push(...rows),
      });
      minTs = Number(firstRows[0]?.[0] ?? 0);
      maxTs = Number(lastRows[0]?.[0] ?? 0);
    }

    symbols.push({
      symbol: rawSymbol,
      min_ts: minTs,
      max_ts: maxTs,
      total_bars: totalBars,
      resolutions: SUPPORTED_RESOLUTIONS,
    });
  }

  return symbols;
}

function staticParquetDataPlugin(): Plugin {
  let outDir = path.resolve(__dirname, 'dist');
  let cachedSymbolsJson: string | null = null;

  const getSymbolsJson = async () => {
    if (!cachedSymbolsJson) {
      const manifest = await generateSymbolsManifest(PARQUET_DIR);
      cachedSymbolsJson = JSON.stringify(manifest, null, 2);
    }
    return cachedSymbolsJson;
  };

  return {
    name: 'static-parquet-data',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const reqPath = (req.url || '').split('?')[0];
        if (reqPath.endsWith('/data/symbols.json')) {
          try {
            const json = await getSymbolsJson();
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(json);
            return;
          } catch (err) {
            next(err);
            return;
          }
        }
        const parquetMatch = reqPath.match(/\/data\/parquet\/([^/]+\.parquet)$/i);
        if (parquetMatch) {
          const filename = path.basename(parquetMatch[1]);
          const fullPath = path.join(PARQUET_DIR, filename);
          if (fs.existsSync(fullPath)) {
            res.setHeader('Content-Type', 'application/octet-stream');
            fs.createReadStream(fullPath).pipe(res);
            return;
          }
        }
        next();
      });
    },
    async writeBundle() {
      if (!fs.existsSync(PARQUET_DIR)) return;
      const distDataDir = path.join(outDir, 'data');
      const distParquetDir = path.join(distDataDir, 'parquet');
      fs.mkdirSync(distParquetDir, { recursive: true });

      const manifest = await generateSymbolsManifest(PARQUET_DIR);
      fs.writeFileSync(path.join(distDataDir, 'symbols.json'), JSON.stringify(manifest, null, 2), 'utf-8');

      const files = fs.readdirSync(PARQUET_DIR).filter((f) => f.endsWith('.parquet'));
      for (const file of files) {
        fs.copyFileSync(path.join(PARQUET_DIR, file), path.join(distParquetDir, file));
      }
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  base: process.env.VITE_BASE_PATH || './',
  plugins: [react(), staticParquetDataPlugin()],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('lightweight-charts')) {
              return 'vendor-charts';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            if (id.includes('react') || id.includes('react-dom') || id.includes('scheduler')) {
              return 'vendor-react';
            }
          }
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
});
