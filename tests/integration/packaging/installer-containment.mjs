import assert from 'node:assert/strict';
import { lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { npmCliPath } from '../../../scripts/release/process.mjs';

const seatbelt = [
  '(version 1)',
  '(allow default)',
  '(deny file-write*)',
  '(allow file-write* (subpath (param "PREFIX")) (subpath (param "SESSION")))',
  '(deny network*)',
  '(deny process-fork)',
  '(deny process-exec)',
  '(allow process-exec (literal (param "NODE")))',
].join('\n');

function systemExecutable(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  assert.ok(stat?.isFile() && stat.uid === 0 && (stat.mode & 0o6022) === 0 && (stat.mode & 0o100) !== 0,
    'Required system containment executable must be root-owned and non-setuid: ' + path);
  return path;
}

export function installerContainment({ prefix, session, outside }) {
  if (process.platform === 'win32') {
    return {
      kind: 'node-permission-model',
      launch: (args) => ({
        command: process.execPath,
        args: ['--permission', '--allow-fs-read=*', '--allow-fs-write=' + prefix, '--allow-fs-write=' + session, ...args],
      }),
    };
  }
  assert.ok(process.getuid() !== 0, 'Installer qualification must run without root privileges');
  const node = realpathSync(process.execPath);
  if (process.platform === 'darwin') {
    const command = systemExecutable('/usr/bin/sandbox-exec');
    return {
      kind: 'seatbelt',
      launch: (args) => ({
        command,
        args: ['-D', 'PREFIX=' + prefix, '-D', 'SESSION=' + session, '-D', 'NODE=' + node, '-p', seatbelt, node, ...args],
      }),
    };
  }
  assert.equal(process.platform, 'linux', 'No installer containment profile for this platform');
  const command = systemExecutable('/usr/bin/bwrap');
  // npm resolves the user's home even with explicit config and cache paths.
  // Give libc only the sandbox user record and its owned session directory.
  assert.doesNotMatch(session, /[:\r\n]/u, 'Unsupported Linux installer session path');
  const passwd = join(session, 'passwd');
  writeFileSync(passwd, 'studio-installer:x:' + process.getuid() + ':' + process.getgid() + '::' + session + ':/usr/sbin/nologin\n', {
    flag: 'wx',
  });
  const toolPaths = [dirname(node), dirname(dirname(realpathSync(npmCliPath())))];
  const mounts = [...new Set(toolPaths)].filter((path) => path !== '/usr' && !path.startsWith('/usr/'))
    .flatMap((path) => ['--ro-bind', path, path]);
  const namespace = [
    '--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts',
    '--die-with-parent', '--new-session', '--cap-drop', 'ALL', '--disable-userns',
    '--ro-bind', '/usr', '/usr', '--ro-bind-try', '/lib', '/lib', '--ro-bind-try', '/lib64', '/lib64',
    '--ro-bind-try', '/etc/ld.so.cache', '/etc/ld.so.cache', ...mounts,
    '--ro-bind', passwd, '/etc/passwd',
    '--proc', '/proc', '--dev', '/dev', '--dir', outside,
    '--bind', prefix, prefix, '--bind', session, session, '--remount-ro', '/', '--chdir', outside,
  ];
  return { kind: 'bubblewrap', launch: (args) => ({ command, args: [...namespace, '--', node, ...args] }) };
}

export function containmentProbe({ prefix, session, outside, registry }) {
  const owned = join(prefix, '.containment-target');
  const link = join(prefix, '.containment-link');
  const denied = join(outside, '.containment-denied');
  const port = Number(new URL(registry).port);
  return ['--input-type=module', '--eval', [
    "import assert from 'node:assert/strict';",
    "import { readFile, symlink, unlink, writeFile } from 'node:fs/promises';",
    "import { connect } from 'node:net';",
    "import { homedir } from 'node:os';",
    "import process from 'node:process';",
    `if (process.platform === 'linux') assert.equal(homedir(), ${JSON.stringify(session)});`,
    `await writeFile(${JSON.stringify(owned)}, 'owned', { flag: 'wx' });`,
    `await symlink('.containment-target', ${JSON.stringify(link)});`,
    `assert.equal(await readFile(${JSON.stringify(link)}, 'utf8'), 'owned');`,
    `await unlink(${JSON.stringify(link)});`,
    `await unlink(${JSON.stringify(owned)});`,
    `await assert.rejects(writeFile(${JSON.stringify(denied)}, 'outside', { flag: 'wx' }), { code: /^(EROFS|EPERM|EACCES)$/ });`,
    'await assert.rejects(new Promise((resolve, reject) => {',
    `  const socket = connect({ host: '127.0.0.1', port: ${port} });`,
    '  socket.once("connect", () => { socket.destroy(); resolve(); });',
    '  socket.once("error", reject);',
    '}), { code: /^(ECONNREFUSED|EPERM|EACCES|ENETUNREACH|EHOSTUNREACH)$/ });',
  ].join('\n')];
}
