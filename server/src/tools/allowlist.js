import { execFile } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SAFE_ENV = {
  PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
  LC_ALL: 'C',
};

export const COMMAND_ALLOWLIST = Object.freeze({
  lscpu_json: { bin: 'lscpu', args: ['-J'] },
  lscpu_text: { bin: 'lscpu', args: [] },
  free_bytes: { bin: 'free', args: ['-b'] },
  lsblk_json: {
    bin: 'lsblk',
    args: ['-J', '-o', 'NAME,SIZE,TYPE,MOUNTPOINT,MODEL,ROTA,TRAN'],
  },
  lspci_gpu: { bin: 'lspci', args: ['-nnk'] },
  dmidecode_mem: { bin: 'dmidecode', args: ['-t', 'memory'] },
  dmidecode_mem_sudo: {
    bin: 'sudo',
    args: ['-n', '/usr/sbin/dmidecode', '-t', 'memory'],
  },
});

export async function runAllowListedCommand(commandKey, executor = execFileAsync) {
  const spec = COMMAND_ALLOWLIST[commandKey];
  if (!spec) {
    return {
      status: 'unauthorized',
      source: commandKey,
      stdout: null,
      error: `Unauthorized command key: ${commandKey}`,
    };
  }

  try {
    const { stdout } = await executor(spec.bin, spec.args, {
      timeout: 5000,
      maxBuffer: 1024 * 1024,
      env: SAFE_ENV,
      shell: false,
    });
    return {
      status: 'success',
      source: `${spec.bin} ${spec.args.join(' ')}`.trim(),
      stdout,
    };
  } catch (err) {
    const stderr = String(err?.stderr || err?.message || '');
    if (err?.code === 'ENOENT') {
      return {
        status: 'tool_missing',
        source: spec.bin,
        stdout: null,
        error: `Utility '${spec.bin}' is not installed on this system.`,
      };
    }
    if (
      err?.code === 'EACCES' ||
      /permission denied|a password is required|operation not permitted/i.test(stderr)
    ) {
      return {
        status: 'permission_denied',
        source: `${spec.bin} ${spec.args.join(' ')}`.trim(),
        stdout: null,
        error: 'Root/sudo privileges are required to read this hardware table.',
      };
    }
    if (err?.killed || err?.signal === 'SIGTERM') {
      return {
        status: 'timeout',
        source: spec.bin,
        stdout: null,
        error: `Command '${spec.bin}' timed out.`,
      };
    }
    return {
      status: 'unsupported',
      source: spec.bin,
      stdout: null,
      error: stderr.trim() || 'Command returned non-zero status.',
    };
  }
}

export async function readSafeSysFile(filePath) {
  const ALLOWED_PREFIXES = ['/proc/', '/sys/'];
  if (!ALLOWED_PREFIXES.some((prefix) => filePath.startsWith(prefix)) || filePath.includes('..')) {
    return { status: 'unauthorized', source: filePath, content: null };
  }

  try {
    await access(filePath, constants.R_OK);
    const content = await readFile(filePath, 'utf8');
    return { status: 'success', source: filePath, content };
  } catch (err) {
    if (err?.code === 'EACCES') {
      return { status: 'permission_denied', source: filePath, content: null };
    }
    return { status: 'unsupported', source: filePath, content: null };
  }
}

async function binaryExists(binName) {
  const searchDirs = SAFE_ENV.PATH.split(':');
  for (const dir of searchDirs) {
    try {
      await access(`${dir}/${binName}`, constants.X_OK);
      return true;
    } catch {
      // continue searching PATH
    }
  }
  return false;
}

export async function discoverSystemCapabilities() {
  const [hasLscpu, hasFree, hasLsblk, hasLspci, hasDmidecode] = await Promise.all([
    binaryExists('lscpu'),
    binaryExists('free'),
    binaryExists('lsblk'),
    binaryExists('lspci'),
    binaryExists('dmidecode'),
  ]);

  let dmidecodeAccess = 'tool_missing';
  if (hasDmidecode) {
    const direct = await runAllowListedCommand('dmidecode_mem');
    if (direct.status === 'success') {
      dmidecodeAccess = 'direct_root';
    } else {
      const sudoCheck = await runAllowListedCommand('dmidecode_mem_sudo');
      dmidecodeAccess = sudoCheck.status === 'success' ? 'scoped_sudo' : 'permission_denied';
    }
  }

  return {
    platform: process.platform,
    arch: process.arch,
    utilities: {
      lscpu: hasLscpu,
      free: hasFree,
      lsblk: hasLsblk,
      lspci: hasLspci,
      dmidecode: hasDmidecode,
    },
    dmidecodeAccess,
  };
}
