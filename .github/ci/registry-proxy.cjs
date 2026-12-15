const dns = require('node:dns/promises');
const http = require('node:http');
const net = require('node:net');

const registry = 'registry.npmjs.org';
const sheetjs = 'cdn.sheetjs.com';
const proxyHost = 'registry-proxy';
const port = 3128;

function serve(allowSheetJS) {
  const hosts = new Map([[registry + ':443', registry]]);
  if (allowSheetJS) hosts.set(sheetjs + ':443', sheetjs);

  const proxy = http.createServer((_, response) => response.writeHead(403).end());
  proxy.on('connect', (request, client, head) => {
    client.on('error', () => client.destroy());
    const target = hosts.get(request.url);
    if (!target) {
      client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }

    const upstream = net.connect({ host: target, port: 443 });
    upstream.once('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
    client.on('close', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    upstream.setTimeout(60_000, () => upstream.destroy());
  });
  // Listen only on the isolated installer network, not the uplink.
  return dns.lookup(proxyHost, { family: 4 }).then(({ address }) => proxy.listen(port, address));
}

function probeTunnel(target, want) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: proxyHost, port, method: 'CONNECT', path: target });
    request.once('connect', (response, socket) => {
      socket.destroy();
      if (response.statusCode === want) resolve();
      else reject(Error(`CONNECT ${target}: expected ${want}, got ${response.statusCode}`));
    });
    request.once('error', reject);
    request.setTimeout(7_000, () => request.destroy(Error('Proxy connection timed out')));
    request.end();
  });
}

function probeDirect() {
  // The documentation-range address cannot belong to a production service.
  // An isolated namespace must reject the direct connection before sending it.
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '192.0.2.1', port: 443 });
    socket.once('connect', () => {
      socket.destroy();
      reject(Error('Installer made a direct external connection'));
    });
    socket.once('error', error => {
      if (['ENETUNREACH', 'EHOSTUNREACH', 'EACCES'].includes(error.code)) resolve();
      else reject(error);
    });
    socket.setTimeout(3_000, () => socket.destroy(Error('Direct route was not rejected locally')));
  });
}

async function probeExternalDNS() {
  const resolver = new dns.Resolver({ timeout: 1000, tries: 1 });
  try {
    await resolver.resolve4('example.com');
  } catch (error) {
    if (['ECONNREFUSED', 'ENOTFOUND', 'ESERVFAIL', 'ETIMEOUT'].includes(error.code)) return;
    throw error;
  }
  throw Error('Installer can resolve DNS outside its isolated network');
}

async function probe(allowSheetJS) {
  await probeTunnel('blocked.energyos-ci.invalid:443', 403);
  await probeTunnel('192.0.2.1:443', 403);
  await probeTunnel(registry + ':80', 403);
  await probeTunnel(registry + ':443', 200);
  await probeTunnel(sheetjs + ':443', allowSheetJS ? 200 : 403);
  await probeDirect();
  await probeExternalDNS();
  console.log(`npm proxy probes passed (SheetJS ${allowSheetJS ? 'allowed' : 'blocked'}; external IP, other host, wrong port, direct route and external DNS blocked)`);
}

const [mode, allow] = process.argv.slice(2);
if (!['--serve', '--probe'].includes(mode) || !['npm', 'npm-sheetjs'].includes(allow)) {
  throw Error('Expected --serve or --probe and npm or npm-sheetjs');
}
(mode === '--serve' ? serve : probe)(allow === 'npm-sheetjs').catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
