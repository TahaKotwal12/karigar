// A pretend AI service on your own computer, for trying Karigar without any account.
// Run: node scripts/mock-provider.mjs   (key: test-key, address: http://127.0.0.1:8787/v1)
import { createServer } from 'node:http';

const PORT = 8787;
const send = (response, status, type, body) => {
  response.writeHead(status, { 'content-type': type });
  response.end(body);
};

createServer((request, response) => {
  request.resume();
  request.on('end', () => {
    console.log(`${request.method} ${request.url}`);
    if (request.headers.authorization !== 'Bearer test-key') {
      send(response, 401, 'application/json', '{"error":{"message":"wrong key"}}');
    } else if (request.url === '/v1/models') {
      const data = [{ id: 'mock-model' }, { id: 'mock-model-large' }];
      send(response, 200, 'application/json', JSON.stringify({ data }));
    } else if (request.url === '/v1/chat/completions') {
      const choices = [{ delta: { content: 'OK' }, finish_reason: 'stop' }];
      const stream = `data: ${JSON.stringify({ choices })}\n\ndata: [DONE]\n\n`;
      send(response, 200, 'text/event-stream', stream);
    } else {
      send(response, 404, 'text/plain', 'not found');
    }
  });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Mock provider on http://127.0.0.1:${PORT}/v1  (key: test-key)`);
});
