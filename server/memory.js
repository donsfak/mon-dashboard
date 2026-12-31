// Swap of the host: Node's os module only knows the memory. /proc/meminfo shows the host's
// values inside the container too.

const GB_IN_KB = 1048576;

// { percent, usedGb, totalGb }, null when there is no swap or the text can't be understood
export function parseSwap(meminfo) {
  const kb = (name) => Number(meminfo.match(new RegExp(`^${name}:\\s+(\\d+) kB`, 'm'))?.[1] ?? NaN);
  const total = kb('SwapTotal');
  const used = total - kb('SwapFree');
  if (!(total > 0) || Number.isNaN(used)) return null;
  return { percent: Math.round(used / total * 100), usedGb: +(used / GB_IN_KB).toFixed(1), totalGb: +(total / GB_IN_KB).toFixed(1) };
}
