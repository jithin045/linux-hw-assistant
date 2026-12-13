import {
  inspectCpuInfo,
  inspectMemoryInfo,
  inspectMemoryUpgradeInfo,
  inspectStorageInfo,
  inspectGpuInfo,
} from './parsers.js';

export const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'get_cpu_info',
      description:
        'Inspect the laptop processor model, architecture, physical cores, logical CPU threads, and max clock frequency.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_memory_info',
      description:
        'Inspect currently installed RAM capacity, available RAM, and swap size from /proc/meminfo or free.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_memory_upgrade_info',
      description:
        'Inspect physical RAM slots (occupied vs available slots), memory generation (e.g. DDR4/DDR5), maximum motherboard RAM capacity, and RAM upgrade compatibility.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_storage_info',
      description:
        'Inspect storage drives/SSDs, models, sizes, partitions, and transport protocol (NVMe vs SATA vs USB).',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_gpu_info',
      description:
        'Inspect integrated and dedicated graphics cards (GPU) and active kernel graphics drivers.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
];

const DISPATCH_MAP = new Map([
  ['get_cpu_info', () => inspectCpuInfo()],
  ['get_memory_info', () => inspectMemoryInfo()],
  ['get_memory_upgrade_info', () => inspectMemoryUpgradeInfo()],
  ['get_storage_info', () => inspectStorageInfo()],
  ['get_gpu_info', () => inspectGpuInfo()],
]);

export async function executeValidatedTool(toolName) {
  const handler = DISPATCH_MAP.get(toolName);
  if (!handler) {
    return {
      tool: toolName,
      status: 'unauthorized',
      error: `Rejected tool '${toolName}': not in allow-list.`,
    };
  }
  return await handler();
}
