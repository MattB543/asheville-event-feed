import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPageTextFetcher } from './fetchPageText';

let server: Server;
let url: string;
const agents: (string | undefined)[] = [];

// Refuses a client that says it is Chrome, as Cragmont Assembly's host does
beforeAll(async () => {
  server = createServer((req, res) => {
    agents.push(req.headers['user-agent']);
    const refused = req.headers['user-agent']?.includes('Chrome');
    res.writeHead(refused ? 429 : 200, { 'Content-Type': 'text/html' });
    res.end(`<title>Camp</title><p>${'Week 1, June 8-13, grades 6-12. '.repeat(20)}</p>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/camp`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

it('asks once more without the Chrome claim when a site answers 429', async () => {
  const fetcher = createPageTextFetcher({ cacheTtlMs: 0, browser: false });
  const page = await fetcher.get(url);
  await fetcher.close();
  expect(page.text).toContain('June 8-13');
  expect(page.method).toBe('fetch');
  expect(agents).toHaveLength(2);
  expect(agents[1]).not.toContain('Chrome');
});
