import 'dotenv/config';
import app from './app.js';

const PORT = Number(process.env.PORT) || 5080;

const server = app.listen(PORT, () => {
  console.log(`TekhAccounts API running on http://localhost:${PORT}`);
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[ERROR] Port ${PORT} is already in use. Run Stop All Tekhtalent.bat first.`);
    process.exit(1);
  }
  throw err;
});
