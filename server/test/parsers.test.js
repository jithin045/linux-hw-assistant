import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDmidecodeMemoryText,
  inspectStorageInfo,
  inspectMemoryUpgradeInfo,
  inspectCpuInfo,
} from '../src/tools/parsers.js';

test('parseDmidecodeMemoryText calculates upgrade headroom accurately when 1 of 2 slots used', () => {
  const sampleDmi = `
Physical Memory Array
	Location: System Board Or Motherboard
	Maximum Capacity: 64 GiB
	Number Of Devices: 2

Memory Device
	Size: 16 GiB
	Locator: DIMM 0
	Type: DDR5
	Speed: 4800 MT/s

Memory Device
	Size: No Module Installed
	Locator: DIMM 1
	Type: Unknown
	Speed: Unknown
`;
  const result = parseDmidecodeMemoryText(sampleDmi);
  assert.equal(result.installed_ram_gib.value, 16);
  assert.equal(result.occupied_slots.value, 1);
  assert.equal(result.available_slots.value, 1);
  assert.equal(result.total_slots.value, 2);
  assert.equal(result.max_supported_ram_gib.value, 64);
  assert.equal(result.memory_generation.value, 'DDR5');
  assert.equal(result.upgrade_analysis.compatibility_confirmed, true);
  assert.equal(result.upgrade_analysis.can_add_more_ram, true);
  assert.equal(result.upgrade_analysis.recommended_max_per_free_slot_gib, 32);
});

test('inspectMemoryUpgradeInfo marks compatibility unconfirmed on permission_denied', async () => {
  const mockRunner = async () => ({
    status: 'permission_denied',
    source: 'dmidecode -t memory',
    stdout: null,
    error: 'Root/sudo privileges are required.',
  });

  const result = await inspectMemoryUpgradeInfo({ runAllowListedCommand: mockRunner });
  assert.equal(result.max_supported_ram_gib.status, 'permission_denied');
  assert.equal(result.max_supported_ram_gib.value, null);
  assert.equal(result.upgrade_analysis.compatibility_confirmed, false);
  assert.equal(result.upgrade_analysis.can_add_more_ram, null);
});

test('inspectStorageInfo identifies NVMe vs SATA drives cleanly', async () => {
  const mockLsblk = async () => ({
    status: 'success',
    source: 'lsblk -J',
    stdout: JSON.stringify({
      blockdevices: [
        { name: 'nvme0n1', size: '512G', type: 'disk', model: 'Samsung SSD 980', rota: false, tran: 'nvme' },
        { name: 'sda', size: '1T', type: 'disk', model: 'WD Blue', rota: true, tran: 'sata' },
      ],
    }),
  });

  const result = await inspectStorageInfo({ runAllowListedCommand: mockLsblk });
  assert.equal(result.devices.status, 'success');
  assert.equal(result.devices.value[0].is_nvme, true);
  assert.equal(result.devices.value[1].is_nvme, false);
});

test('inspectCpuInfo falls back to /proc/cpuinfo when lscpu is missing', async () => {
  const result = await inspectCpuInfo({
    runAllowListedCommand: async () => ({ status: 'tool_missing', source: 'lscpu', stdout: null }),
    readSafeSysFile: async () => ({
      status: 'success',
      source: '/proc/cpuinfo',
      content: 'processor\t: 0\nmodel name\t: Intel(R) Core(TM) i3-1115G4 @ 3.00GHz\nprocessor\t: 1\n',
    }),
  });

  assert.equal(result.model_name.source, '/proc/cpuinfo');
  assert.equal(result.logical_cpus.value, 2);
});
