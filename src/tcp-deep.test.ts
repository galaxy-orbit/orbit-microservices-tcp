import { describe, test, expect, afterAll, spyOn } from 'bun:test';
import { TcpServer } from './tcp-server';
import { TcpClient } from './tcp-client';

const PORT = 33_212;
const server = new TcpServer({ host: '127.0.0.1', port: PORT });
const client = new TcpClient({ host: '127.0.0.1', port: PORT });

afterAll(async () => {
  await client.close();
  await server.close();
});

describe('TcpClient — event dispatch, idempotency, and failures', () => {
  test('connect can be called repeatedly and send dispatches immediately', async () => {
    const events: any[] = [];
    server.addHandler('evt/one', async (data: any) => { events.push(data); }, true);
    server.addHandler('echo/info', async (data: any) => ({ ...data, ok: true }));
    await server.listen(() => {});
    await client.connect();
    await client.connect();
    expect(await client.send<{ id: number; ok: boolean }, { id: number }>('echo/info', { id: 1 })).toEqual({ id: 1, ok: true });

    client.emit('evt/one', { n: 1 });
    await new Promise((r) => setTimeout(r, 100));
    expect(events).toEqual([{ n: 1 }]);

    // emit before connect auto-connects then dispatches
    const fresh = new TcpClient({ host: '127.0.0.1', port: PORT });
    fresh.emit('evt/one', { n: 2 });
    await new Promise((r) => setTimeout(r, 150));
    expect(events).toContainEqual({ n: 2 });
    await fresh.close();
  }, 15000);

  test('connect rejects when the server is unreachable and on malformed responses', async () => {
    const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
    try {
      const dead = new TcpClient({ host: '127.0.0.1', port: 2 });
      await expect(dead.connect()).rejects.toThrow();

      // Malformed JSON line from the server is logged, not thrown
      const badServer = Bun.listen<any>({
        hostname: '127.0.0.1', port: 0,
        socket: {
          open() {},
          data(socket) { socket.write('not-json\n'); },
          close() {},
          error() {},
        },
      });
      const badClient = new TcpClient({ host: '127.0.0.1', port: badServer.port });
      await badClient.connect();
      const pending = badClient.send('x/y', {}).then(() => 'resolved', () => 'never');
      await new Promise((r) => setTimeout(r, 100));
      expect(errorSpy).toHaveBeenCalled();
      await badClient.close();
      badServer.stop(true);
      void pending;
    } finally {
      errorSpy.mockRestore();
    }
  }, 15000);

  test('closing the client completes cleanly even without an open socket', async () => {
    const unused = new TcpClient({ host: '127.0.0.1', port: PORT });
    await expect(unused.close()).resolves.toBeUndefined();
  });
});
