import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import net, { type AddressInfo } from 'node:net';
import test from 'node:test';

import { createBrowserUseViewerWebSocketAuthentication } from '@/modules/browser-use/index.js';
import { createWebSocketServer } from '@/modules/websocket/services/websocket-server.service.js';

type Dependencies = Parameters<typeof createWebSocketServer>[1];

/** Sends a raw upgrade, because a normal client refuses to send these requests. */
async function sendUpgrade(
  port: number,
  target: string,
  cookie?: string,
  { host = 'localhost', origin }: { host?: string; origin?: string } = {},
): Promise<string> {
  const socket = net.connect(port, '127.0.0.1');
  socket.write([
    `GET ${target} HTTP/1.1`,
    `Host: ${host}`,
    ...(origin ? [`Origin: ${origin}`] : []),
    'Upgrade: websocket',
    'Connection: Upgrade',
    'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
    'Sec-WebSocket-Version: 13',
    ...(cookie ? [`Cookie: ${cookie}`] : []),
    '\r\n',
  ].join('\r\n'));
  const [answer] = await once(socket, 'data');
  socket.destroy();
  return String(answer).split('\r\n')[0];
}

test('malformed WebSocket upgrades are refused and do not stop the server', async () => {
  const server = createServer();
  const webSocketServer = createWebSocketServer(server, {
    verifyClient: { isPlatform: false, authenticateWebSocket: () => null },
    authenticateBrowserUseViewer: createBrowserUseViewerWebSocketAuthentication(
      () => true,
      'viewer_cookie',
    ),
  } as unknown as Dependencies);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;

  try {
    assert.match(await sendUpgrade(port, '//'), / 401 /);
    assert.match(
      await sendUpgrade(port, '/api/browser-use/sessions/one/viewer/websockify', 'viewer_cookie=%E0%A4%A'),
      / 401 /,
    );
  } finally {
    webSocketServer.close();
    server.close();
  }
});

test('a Co-browse viewer socket opens only for the local host and origin, also with a valid cookie', async () => {
  const server = createServer();
  const webSocketServer = createWebSocketServer(server, {
    verifyClient: { isPlatform: false, authenticateWebSocket: () => null },
    browserUseViewer: () => undefined,
    authenticateBrowserUseViewer: createBrowserUseViewerWebSocketAuthentication(
      () => true,
      'viewer_cookie',
    ),
  } as unknown as Dependencies);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const open = (headers: { host?: string; origin?: string }) => sendUpgrade(
    port, '/api/browser-use/sessions/one/viewer/websockify', 'viewer_cookie=grant', headers,
  );

  try {
    assert.match(await open({ host: 'localhost:3001', origin: 'http://localhost:3001' }), / 101 /);
    assert.match(await open({ host: 'localhost:3001', origin: 'http://other.invalid' }), / 401 /);
    assert.match(await open({ host: 'other.invalid', origin: 'http://other.invalid' }), / 401 /);
  } finally {
    for (const client of webSocketServer.clients) client.terminate();
    webSocketServer.close();
    server.close();
  }
});
