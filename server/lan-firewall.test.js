import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../host/lan-firewall.sh', import.meta.url));

// Runs the script with fake iptables / ip6tables that only write down their
// arguments: the machine's real firewall is never touched.
const run = (action, env = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'lan-firewall-'));
  try {
    const log = join(dir, 'calls.log');
    writeFileSync(log, '');
    for (const name of ['iptables', 'ip6tables']) {
      // -D fails as it does once no rule is left: it is what ends the script's loop
      writeFileSync(join(dir, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n[ "$1" != "-D" ]\n`);
      chmodSync(join(dir, name), 0o755);
    }
    const { status, stderr } = spawnSync('sh', [SCRIPT, action], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, IPT: join(dir, 'iptables'), IP6T: join(dir, 'ip6tables'), LAN_IFACES: 'lan0', ...env },
    });
    assert.equal(status, 0, stderr);
    return readFileSync(log, 'utf8').trim().split('\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const openPorts = (calls, command) => [
  ...new Set(
    calls
      .filter((call) => call.startsWith(`${command} -A`) && call.endsWith('-j RETURN'))
      .flatMap((call) => call.match(/--ctorigdstport (\d+)/)?.[1] ?? []),
  ),
];

test('IPv4: hooks DOCKER-USER, opens the allowlist and drops the rest', () => {
  const calls = run('apply');
  assert.ok(calls.includes('iptables -I DOCKER-USER 1 -i lan0 -j MEDIAHUB-LAN'));
  assert.deepEqual(openPorts(calls, 'iptables'), ['8096', '5055', '6881']);
  assert.equal(calls.filter((call) => call.startsWith('iptables -A')).at(-1), 'iptables -A MEDIAHUB-LAN -j DROP');
});

// Docker's userland proxy accepts IPv6 connections on the host itself, so they
// go through INPUT and never reach DOCKER-USER
test('IPv6: hooks INPUT too, and opens no container port', () => {
  const calls = run('apply');
  assert.ok(calls.includes('ip6tables -I INPUT 1 -i lan0 -j MEDIAHUB-LAN'));
  assert.ok(calls.includes('ip6tables -I DOCKER-USER 1 -i lan0 -j MEDIAHUB-LAN'));
  assert.deepEqual(openPorts(calls, 'ip6tables'), ['22', '546', '5353', '41641']);
  assert.equal(calls.filter((call) => call.startsWith('ip6tables -A')).at(-1), 'ip6tables -A MEDIAHUB-LAN -j DROP');
});

// Without neighbour discovery, the machine loses IPv6 altogether
test('IPv6: lets ICMPv6 through', () => {
  assert.ok(run('apply').includes('ip6tables -A MEDIAHUB-LAN -p ipv6-icmp -j RETURN'));
});

test('IPv6: the open ports can be changed, down to none', () => {
  assert.deepEqual(openPorts(run('apply', { ALLOW_PORTS6: '22 8096' }), 'ip6tables'), ['22', '8096']);
  assert.deepEqual(openPorts(run('apply', { ALLOW_PORTS6: '' }), 'ip6tables'), []);
});

test('never hooks the IPv4 INPUT chain, which carries SSH and the host services', () => {
  assert.ok(!run('apply').some((call) => /^iptables -\w INPUT/.test(call)));
});

test('remove: unhooks and deletes both chains', () => {
  const calls = run('remove');
  for (const hook of ['iptables -D DOCKER-USER', 'ip6tables -D DOCKER-USER', 'ip6tables -D INPUT']) {
    assert.ok(calls.includes(`${hook} -i lan0 -j MEDIAHUB-LAN`), hook);
  }
  assert.ok(calls.includes('iptables -X MEDIAHUB-LAN'));
  assert.ok(calls.includes('ip6tables -X MEDIAHUB-LAN'));
});
