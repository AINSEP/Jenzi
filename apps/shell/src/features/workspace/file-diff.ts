type Line = { line: number; text: string };
export type DiffRow = { left?: Line; right?: Line; changed: boolean };

function lines(source: string | null) {
  return (source?.match(/[^\n]*\n|[^\n]+$/g) ?? []).map((text, index) => ({ text, line: index + 1 }));
}

/** Longest common subsequence for the changed region alone. Capping the table at 2 MiB
 * keeps a regenerated lockfile from monopolizing the renderer. */
function alignMiddle(left: Line[], right: Line[]) {
  const width = right.length + 1;
  const lengths = new Uint16Array((left.length + 1) * width);
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      const index = i * width + j;
      lengths[index] = left[i].text === right[j].text ? lengths[index + width + 1] + 1
        : Math.max(lengths[index + width], lengths[index + 1]);
    }
  }
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length || j < right.length) {
    const startI = i;
    const startJ = j;
    while (i < left.length && j < right.length && left[i].text !== right[j].text) {
      const index = i * width + j;
      if (lengths[index + width] >= lengths[index + 1]) i++;
      else j++;
    }
    if (i === left.length || j === right.length) {
      i = left.length;
      j = right.length;
    }
    for (let n = 0; n < Math.max(i - startI, j - startJ); n++) {
      rows.push({ changed: true, left: startI + n < i ? left[startI + n] : undefined, right: startJ + n < j ? right[startJ + n] : undefined });
    }
    if (i < left.length) rows.push({ changed: false, left: left[i++], right: right[j++] });
  }
  return rows;
}

export function fileDiff(before: string | null, after: string | null) {
  const fullFiles = { rows: [] as DiffRow[], bounded: true, removed: undefined, added: undefined };
  if (Math.max(before?.length ?? 0, after?.length ?? 0) > 256_000) return fullFiles;
  const left = lines(before);
  const right = lines(after);
  const shorter = Math.min(left.length, right.length);
  let start = 0;
  let suffix = 0;
  while (start < shorter && left[start].text === right[start].text) start++;
  while (suffix < shorter - start && left[left.length - suffix - 1].text === right[right.length - suffix - 1].text) suffix++;
  const height = left.length - suffix - start;
  const width = right.length - suffix - start;
  if ((height + 1) * (width + 1) > 1_048_576 || Math.max(left.length, right.length) > 5_000) {
    return fullFiles;
  }
  const rows = left.slice(0, start).map((line, index): DiffRow => ({ left: line, right: right[index], changed: false }));
  const middle = alignMiddle(left.slice(start, start + height), right.slice(start, start + width));
  rows.push(...middle);
  for (let n = suffix; n > 0; n--) rows.push({ left: left[left.length - n], right: right[right.length - n], changed: false });
  return { rows, bounded: false, added: middle.filter(row => row.changed && row.right).length,
    removed: middle.filter(row => row.changed && row.left).length };
}
