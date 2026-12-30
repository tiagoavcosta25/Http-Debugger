import { createServer } from 'node:http';

const server = createServer((request, response) => {
  request.resume();

  if (request.method !== 'POST' || request.url !== '/quote') {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ currency: 'EUR', amount: null }));
});

server.listen(4102, '127.0.0.1', () => {
  console.log('Pricing service listening at http://127.0.0.1:4102');
});
