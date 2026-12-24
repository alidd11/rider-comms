// Operator tool: only read the provider's response to an existing staff self-test.
import { stdin } from 'node:process';
import { checkExpoPushReceipts } from '../backend/src/expoPush.ts';

try {
  // Read from stdin rather than command arguments or a saved file.
  stdin.setEncoding('utf8');
  let body = '';
  for await (const chunk of stdin) {
    body += chunk;
    if (body.length > 4096) throw new Error('Receipt list is too long');
  }
  const ids = body.trim().split(/\s+/);
  const result = await checkExpoPushReceipts(ids, (url, init) =>
    fetch(url, { ...init, signal: AbortSignal.timeout(10_000), redirect: 'error' }), process.env.EXPO_ACCESS_TOKEN);
  console.log(JSON.stringify(result));
  if (result.pending || Object.keys(result.failures).length) process.exitCode = 2;
} catch {
  // Inputs, provider response text and credentials never print.
  console.error('Receipt lookup failed. Use 1 to 100 whitespace-separated IDs from a recent staff self-test and verify Expo access.');
  process.exitCode = 1;
}
