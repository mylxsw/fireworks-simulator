import { randomBytes, randomUUID } from 'node:crypto';
import { linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';

if (!process.env.DYHUB_WEBHOOK_SECRET?.trim()) {
  const secretFile = new URL('../data/dyhub-webhook-secret', import.meta.url);
  let secret;
  try {
    secret = readFileSync(secretFile, 'utf8').trim();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const pending = new URL(`../data/.webhook-secret-${randomUUID()}`, import.meta.url);
    writeFileSync(pending, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
    try {
      linkSync(pending, secretFile);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    } finally {
      unlinkSync(pending);
    }
    secret = readFileSync(secretFile, 'utf8').trim();
  }
  if (!secret) throw new Error('Docker Webhook secret file is empty');
  process.env.DYHUB_WEBHOOK_SECRET = secret;
}

await import('../scripts/live-server.mjs');
