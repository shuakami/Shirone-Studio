import { randomBytes, randomInt } from 'node:crypto';
import { BlockList } from 'node:net';
import os from 'node:os';
import { reject } from './http.mjs';

const privateIPs = new BlockList();
privateIPs.addSubnet('10.0.0.0', 8);
privateIPs.addSubnet('172.16.0.0', 12);
privateIPs.addSubnet('192.168.0.0', 16);
const lifetime = 8 * 3600;

export function createLan() {
  // Only use directly connected private networks, never the Host or forwarded headers.
  const networks = new Map();
  for (const nic of Object.values(os.networkInterfaces()).flat()) {
    if (!nic || nic.internal || nic.family !== 'IPv4' || !nic.cidr || !privateIPs.check(nic.address)) continue;
    const prefix = Number(nic.cidr.split('/')[1]);
    if (!Number.isInteger(prefix) || prefix < 1 || prefix > 30) continue;
    const peers = new BlockList();
    peers.addSubnet(nic.address, prefix);
    networks.set(nic.address, peers);
  }
  const sessions = new Map();
  let challenge;

  function origin(socket, port) {
    const { localAddress, remoteAddress } = socket;
    if (!networks.get(localAddress)?.check(remoteAddress) || !privateIPs.check(remoteAddress)) {
      reject(403, '请连接电脑所在的局域网。');
    }
    return new URL(`http://${localAddress}:${port}`).origin;
  }

  // Only the loopback UI can issue a code. Refreshing it invalidates the old one.
  function issue(port) {
    const urls = [...networks.keys()].map(ip => `http://${ip}:${port}/`);
    if (!urls.length) reject(503, '未找到局域网地址，请在连接 Wi-Fi 后重启工作台。');
    const code = String(randomInt(10000000, 100000000));
    const expires = Date.now() + 5 * 60 * 1000;
    challenge = { code, expires, attempts: 8 };
    return { code, expires, urls };
  }

  function pair(req, res, code) {
    if (!challenge || challenge.expires <= Date.now()) reject(403, '配对码已失效，请在电脑上重新获取。');
    if (!challenge.attempts) reject(429, '尝试次数过多，请在电脑上重新获取配对码。');
    challenge.attempts--;
    if (code !== challenge.code) reject(403, '配对码不正确，请重新输入。');
    challenge = undefined;
    const id = randomBytes(32).toString('base64url');
    for (const [key, session] of sessions) if (session.expires <= Date.now()) sessions.delete(key);
    if (sessions.size >= 16) sessions.delete(sessions.keys().next().value);
    sessions.set(id, { address: req.socket.remoteAddress, expires: Date.now() + lifetime * 1000 });
    res.setHeader('Set-Cookie', `shirone_lan=${id}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${lifetime}`);
  }

  function paired(req) {
    const id = req.headers.cookie?.match(/(?:^|;\s*)shirone_lan=([\w-]+)(?:;|$)/)?.[1];
    const session = sessions.get(id);
    return session?.address === req.socket.remoteAddress && session.expires > Date.now();
  }

  return { origin, issue, pair, paired };
}
