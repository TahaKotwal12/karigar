// A pretend plug-in server that talks over stdin and stdout.
import { createInterface } from 'node:readline';

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const mode = process.argv[2] ?? '';
if (mode === 'crash') {
  process.stderr.write('could not start: missing thing\n');
  process.exit(1);
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined || method === undefined) return;
  const reply = (result) => send({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    process.stdout.write('a line that is not JSON\n');
    // The client must answer this and carry on.
    send({ jsonrpc: '2.0', id: 'srv-1', method: 'ping' });
    send({ jsonrpc: '2.0', method: 'notifications/message', params: {} });
    return reply({ protocolVersion: '2025-06-18', capabilities: {} });
  }
  if (method === 'tools/list') {
    return reply({ tools: [{ name: 'echo', inputSchema: { type: 'object' } }] });
  }
  if (params?.name === 'silent') return;
  if (params?.name === 'die') process.exit(1);
  const key = process.env.DEMO_KEY ?? '';
  const other = process.env.OTHER_TOKEN ?? '';
  const text = `${JSON.stringify(params?.arguments)} key=${key} other=${other}`;
  reply({ content: [{ type: 'text', text }] });
});
