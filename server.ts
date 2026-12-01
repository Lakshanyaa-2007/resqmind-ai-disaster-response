import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createResQMindApp } from './server/app.ts';
import { createDatabase } from './server/db.ts';
import { ensureDemoDataSeeded } from './server/services/seedDemo.ts';

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const dataRootDir = path.resolve(process.cwd(), 'data');
  const { db } = createDatabase(path.join(dataRootDir, 'resqmind.sqlite'));

  await ensureDemoDataSeeded(db, dataRootDir);

  const app = createResQMindApp({ db, dataRootDir });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`ResQMind AI full-stack server running at http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ResQMind AI server:', err);
  process.exit(1);
});
