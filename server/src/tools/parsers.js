import { readdir } from 'node:fs/promises';
import { runAllowListedCommand, readSafeSysFile } from './allowlist.js';

function field(value, source, status = 'success', note = undefined) {
  const out = { value, source, status };
  if (note) out.note = note;
  return out;
}

function bytesToGiB(bytes) {
  return Number((bytes / 1024 ** 3).toFixed(2));
}

function parseSizeToGiB(sizeStr) {
  if (!sizeStr) return null;
  const match = sizeStr.trim().match(/^([\d.]+)\s*(B|KB|KiB|MB|MiB|GB|GiB|TB|TiB)$/i);
  if (!match) return null;
  const num = parseFloat(match[1]);
  const unit = match[2].toUpperCase();
  const multipliers = {
    B: 1 / 1024 ** 3,
    KB: 1000 / 1024 ** 3,
    KIB: 1 / 1024 ** 2,
    MB: 1000 ** 2 / 1024 ** 3,
    MIB: 1 / 1024,
    GB: 1000 ** 3 / 1024 ** 3,
    GIB: 1,
    TB: 1000 ** 4 / 1024 ** 3,
    TIB: 1024,
  };
  return Number((num * (multipliers[unit] || 1)).toFixed(2));
}

export async function inspectCpuInfo(deps = { runAllowListedCommand, readSafeSysFile }) {
  const jsonRes = await deps.runAllowListedCommand('lscpu_json');
  if (jsonRes.status === 'success') {
    try {
      const parsed = JSON.parse(jsonRes.stdout);
      const map = Object.fromEntries(
        (parsed.lscpu || []).map((item) => [item.field.replace(/:$/, '').trim(), item.data])
      );
      return {
        tool: 'get_cpu_info',
        architecture: field(map['Architecture'] || process.arch, 'lscpu -J'),
        model_name: field(
          map['Model name'] || null,
          'lscpu -J',
          map['Model name'] ? 'success' : 'unsupported'
        ),
        logical_cpus: field(map['CPU(s)'] ? Number(map['CPU(s)']) : null, 'lscpu -J'),
        cores_per_socket: field(
          map['Core(s) per socket'] ? Number(map['Core(s) per socket']) : null,
          'lscpu -J'
        ),
        sockets: field(map['Socket(s)'] ? Number(map['Socket(s)']) : null, 'lscpu -J'),
        max_mhz: field(
          map['CPU max MHz'] ? Number(map['CPU max MHz']) : null,
          'lscpu -J',
          map['CPU max MHz'] ? 'success' : 'unsupported'
        ),
      };
    } catch {
      // fall through to /proc/cpuinfo
    }
  }

  const procRes = await deps.readSafeSysFile('/proc/cpuinfo');
  if (procRes.status !== 'success') {
    return {
      tool: 'get_cpu_info',
      architecture: field(process.arch, 'node:process'),
      model_name: field(null, '/proc/cpuinfo', procRes.status),
      logical_cpus: field(null, '/proc/cpuinfo', procRes.status),
    };
  }

  const lines = procRes.content.split('\n');
  const processors = lines.filter((l) => /^processor\s*:/i.test(l)).length;
  const modelLine = lines.find((l) => /^(model name|Hardware|Processor)\s*:/i.test(l));
  const model = modelLine ? modelLine.split(':')[1].trim() : null;

  return {
    tool: 'get_cpu_info',
    architecture: field(process.arch, 'node:process'),
    model_name: field(model, '/proc/cpuinfo', model ? 'success' : 'unsupported'),
    logical_cpus: field(processors || null, '/proc/cpuinfo', processors ? 'success' : 'unsupported'),
  };
}

export async function inspectMemoryInfo(deps = { runAllowListedCommand, readSafeSysFile }) {
  const procMem = await deps.readSafeSysFile('/proc/meminfo');
  if (procMem.status === 'success') {
    const getKb = (key) => {
      const m = procMem.content.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm'));
      return m ? Number(m[1]) * 1024 : null;
    };
    const totalBytes = getKb('MemTotal');
    const availBytes = getKb('MemAvailable');
    const swapTotalBytes = getKb('SwapTotal');

    return {
      tool: 'get_memory_info',
      installed_ram_gib: field(
        totalBytes !== null ? bytesToGiB(totalBytes) : null,
        '/proc/meminfo',
        totalBytes !== null ? 'success' : 'unsupported'
      ),
      available_ram_gib: field(
        availBytes !== null ? bytesToGiB(availBytes) : null,
        '/proc/meminfo',
        availBytes !== null ? 'success' : 'unsupported'
      ),
      swap_total_gib: field(
        swapTotalBytes !== null ? bytesToGiB(swapTotalBytes) : null,
        '/proc/meminfo',
        swapTotalBytes !== null ? 'success' : 'unsupported'
      ),
    };
  }

  const freeRes = await deps.runAllowListedCommand('free_bytes');
  if (freeRes.status !== 'success') {
    return {
      tool: 'get_memory_info',
      installed_ram_gib: field(null, 'free -b', freeRes.status, freeRes.error),
      available_ram_gib: field(null, 'free -b', freeRes.status, freeRes.error),
    };
  }

  const memLine = freeRes.stdout.split('\n').find((l) => /^Mem:/i.test(l));
  const parts = memLine ? memLine.trim().split(/\s+/) : [];
  return {
    tool: 'get_memory_info',
    installed_ram_gib: field(parts[1] ? bytesToGiB(Number(parts[1])) : null, 'free -b'),
    available_ram_gib: field(parts[6] ? bytesToGiB(Number(parts[6])) : null, 'free -b'),
  };
}

export function parseDmidecodeMemoryText(stdout, sourceLabel = 'dmidecode -t memory') {
  const maxCapMatch = stdout.match(/Maximum Capacity:\s*(.+)/i);
  const numDevicesMatch = stdout.match(/Number Of Devices:\s*(\d+)/i);

  const blocks = stdout.split(/\n(?=Memory Device\b)/);
  const slots = [];

  for (const block of blocks) {
    if (!block.startsWith('Memory Device')) continue;
    const sizeMatch = block.match(/^\s*Size:\s*(.+)$/m);
    const typeMatch = block.match(/^\s*Type:\s*(.+)$/m);
    const speedMatch = block.match(/^\s*Speed:\s*(.+)$/m);
    const locatorMatch = block.match(/^\s*Locator:\s*(.+)$/m);

    if (!sizeMatch) continue;
    const rawSize = sizeMatch[1].trim();
    const populated = !/no module installed|not installed|none/i.test(rawSize);
    slots.push({
      locator: locatorMatch ? locatorMatch[1].trim() : 'Unknown',
      populated,
      size_raw: rawSize,
      size_gib: populated ? parseSizeToGiB(rawSize) : 0,
      type: typeMatch ? typeMatch[1].trim() : 'Unknown',
      speed: speedMatch ? speedMatch[1].trim() : 'Unknown',
    });
  }

  const installedModules = slots.filter((s) => s.populated);
  const totalSlots = numDevicesMatch ? Number(numDevicesMatch[1]) : slots.length;
  const occupiedSlots = installedModules.length;
  const availableSlots = Math.max(0, totalSlots - occupiedSlots);
  const installedTotalGiB = Number(
    installedModules.reduce((acc, m) => acc + (m.size_gib || 0), 0).toFixed(2)
  );
  const maxSupportedRaw = maxCapMatch ? maxCapMatch[1].trim() : null;
  const maxSupportedGiB = parseSizeToGiB(maxSupportedRaw);
  const generations = [
    ...new Set(installedModules.map((m) => m.type).filter((t) => t && t !== 'Unknown')),
  ];

  const canConfirm = totalSlots > 0 && maxSupportedGiB !== null && installedTotalGiB > 0;

  let upgradeAnalysis;
  if (!canConfirm) {
    upgradeAnalysis = {
      compatibility_confirmed: false,
      can_add_more_ram: null,
      max_additional_ram_gib: null,
      reason: 'Motherboard slot count or maximum supported RAM capacity could not be verified.',
    };
  } else if (availableSlots === 0) {
    upgradeAnalysis = {
      compatibility_confirmed: true,
      can_add_more_ram: false,
      max_additional_ram_gib: 0,
      reason: `All ${totalSlots} memory slots are currently occupied (replacing existing sticks would be required, up to ${maxSupportedGiB} GiB board max).`,
    };
  } else {
    const remainingHeadroomGiB = Math.max(0, Number((maxSupportedGiB - installedTotalGiB).toFixed(2)));
    const maxPerSlotGiB = Number((maxSupportedGiB / totalSlots).toFixed(2));
    const maxSingleStickGiB = Math.min(remainingHeadroomGiB, maxPerSlotGiB);
    upgradeAnalysis = {
      compatibility_confirmed: remainingHeadroomGiB > 0,
      can_add_more_ram: remainingHeadroomGiB > 0,
      max_additional_ram_gib: remainingHeadroomGiB,
      recommended_max_per_free_slot_gib: maxSingleStickGiB,
      reason:
        remainingHeadroomGiB > 0
          ? `${availableSlots} of ${totalSlots} slot(s) free; board supports up to ${maxSupportedGiB} GiB total (${remainingHeadroomGiB} GiB headroom).`
          : `Board maximum capacity (${maxSupportedGiB} GiB) is already reached.`,
    };
  }

  return {
    tool: 'get_memory_upgrade_info',
    installed_ram_gib: field(
      installedTotalGiB || null,
      sourceLabel,
      installedTotalGiB ? 'success' : 'unsupported'
    ),
    occupied_slots: field(
      totalSlots ? occupiedSlots : null,
      sourceLabel,
      totalSlots ? 'success' : 'unsupported'
    ),
    available_slots: field(
      totalSlots ? availableSlots : null,
      sourceLabel,
      totalSlots ? 'success' : 'unsupported'
    ),
    total_slots: field(totalSlots || null, sourceLabel, totalSlots ? 'success' : 'unsupported'),
    max_supported_ram_gib: field(
      maxSupportedGiB,
      sourceLabel,
      maxSupportedGiB !== null ? 'success' : 'unsupported'
    ),
    memory_generation: field(
      generations[0] || null,
      sourceLabel,
      generations.length > 0 ? 'success' : 'unsupported'
    ),
    installed_modules: installedModules,
    upgrade_analysis: upgradeAnalysis,
  };
}

export async function inspectMemoryUpgradeInfo(deps = { runAllowListedCommand }) {
  let dmiRes = await deps.runAllowListedCommand('dmidecode_mem');
  if (dmiRes.status === 'permission_denied') {
    const sudoRes = await deps.runAllowListedCommand('dmidecode_mem_sudo');
    if (sudoRes.status === 'success') {
      dmiRes = sudoRes;
    }
  }

  if (dmiRes.status !== 'success') {
    return {
      tool: 'get_memory_upgrade_info',
      installed_ram_gib: field(null, dmiRes.source, dmiRes.status, dmiRes.error),
      occupied_slots: field(null, dmiRes.source, dmiRes.status, dmiRes.error),
      available_slots: field(null, dmiRes.source, dmiRes.status, dmiRes.error),
      total_slots: field(null, dmiRes.source, dmiRes.status, dmiRes.error),
      max_supported_ram_gib: field(null, dmiRes.source, dmiRes.status, dmiRes.error),
      memory_generation: field(null, dmiRes.source, dmiRes.status, dmiRes.error),
      upgrade_analysis: {
        compatibility_confirmed: false,
        can_add_more_ram: null,
        max_additional_ram_gib: null,
        reason: `Cannot confirm RAM upgrade compatibility because '${dmiRes.source}' returned status '${dmiRes.status}' (${dmiRes.error}).`,
      },
    };
  }

  return parseDmidecodeMemoryText(dmiRes.stdout, dmiRes.source);
}

export async function inspectStorageInfo(deps = { runAllowListedCommand }) {
  const lsblkRes = await deps.runAllowListedCommand('lsblk_json');
  if (lsblkRes.status !== 'success') {
    return {
      tool: 'get_storage_info',
      devices: field([], lsblkRes.source, lsblkRes.status, lsblkRes.error),
    };
  }

  try {
    const parsed = JSON.parse(lsblkRes.stdout);
    const disks = (parsed.blockdevices || [])
      .filter((dev) => dev.type === 'disk')
      .map((dev) => {
        const tran = (dev.tran || '').toLowerCase();
        const isNvme = tran === 'nvme' || /^nvme/i.test(dev.name || '');
        const mediaType = isNvme
          ? 'NVMe SSD'
          : dev.rota === false || dev.rota === '0' || dev.rota === 0
          ? 'SSD (Non-rotational)'
          : dev.rota === true || dev.rota === '1' || dev.rota === 1
          ? 'HDD (Rotational)'
          : 'Unknown';

        return {
          name: dev.name,
          model: dev.model ? dev.model.trim() : 'Unknown',
          size: dev.size,
          transport: tran ? tran.toUpperCase() : isNvme ? 'NVME' : 'Unknown',
          is_nvme: isNvme,
          media_type: mediaType,
          partitions: (dev.children || []).map((c) => ({
            name: c.name,
            size: c.size,
            mountpoint: c.mountpoint || null,
          })),
        };
      });

    return {
      tool: 'get_storage_info',
      devices: field(disks, lsblkRes.source, 'success'),
    };
  } catch {
    return {
      tool: 'get_storage_info',
      devices: field([], lsblkRes.source, 'unsupported', 'Failed to parse lsblk JSON output.'),
    };
  }
}

export async function inspectGpuInfo(deps = { runAllowListedCommand, readSafeSysFile, readdir }) {
  const lspciRes = await deps.runAllowListedCommand('lspci_gpu');
  if (lspciRes.status === 'success') {
    const lines = lspciRes.stdout.split('\n');
    const gpus = [];

    for (let i = 0; i < lines.length; i++) {
      if (/(VGA compatible controller|3D controller|Display controller)/i.test(lines[i])) {
        const header = lines[i].trim();
        let driver = null;
        for (let j = i + 1; j < Math.min(i + 5, lines.length); j++) {
          if (/^\S/.test(lines[j])) break;
          const drvMatch = lines[j].match(/Kernel driver in use:\s*(.+)/i);
          if (drvMatch) driver = drvMatch[1].trim();
        }
        gpus.push({ description: header, kernel_driver: driver });
      }
    }

    return {
      tool: 'get_gpu_info',
      gpus: field(gpus, lspciRes.source, gpus.length > 0 ? 'success' : 'unsupported'),
    };
  }

  try {
    const entries = await (deps.readdir || readdir)('/sys/class/drm');
    const cards = entries.filter((e) => /^card\d+$/.test(e));
    const gpuList = [];
    for (const card of cards) {
      const vendor = await deps.readSafeSysFile(`/sys/class/drm/${card}/device/vendor`);
      const device = await deps.readSafeSysFile(`/sys/class/drm/${card}/device/device`);
      gpuList.push({
        card,
        vendor_id: vendor.content ? vendor.content.trim() : null,
        device_id: device.content ? device.content.trim() : null,
      });
    }
    return {
      tool: 'get_gpu_info',
      gpus: field(gpuList, '/sys/class/drm', gpuList.length > 0 ? 'success' : 'unsupported'),
    };
  } catch {
    return {
      tool: 'get_gpu_info',
      gpus: field([], lspciRes.source, lspciRes.status, lspciRes.error),
    };
  }
}
