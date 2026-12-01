// Compare executable structure in source order. Constants are deliberately absent.
function shapes(code) {
  const reachable = new Set();
  const pending = [0];
  while (pending.length) {
    const at = pending.pop();
    if (at >= code.length || reachable.has(at)) continue;
    reachable.add(at);
    const [op, mode, field] = code[at];
    if (op !== 'DAT' && op !== 'JMP') pending.push(at + 1);
    if (['JMP','SPL','DJN','JMN','JMZ'].includes(op)) {
      if (mode === '@') {
        for (let i = 0; i < code.length; i++) pending.push(i);
      } else pending.push((at + field) % 800);
    }
  }
  const full = [], live = [];
  for (const [at, [op, a, , b]] of code.entries()) {
    if (op === 'DAT' || op === 'NOP') continue;
    const shape = op + a + b;
    full.push(shape);
    if (reachable.has(at)) live.push(shape);
  }
  return {full, live};
}

function edits(left, right) {
  let prev = Array.from({length:right.length + 1}, (_, i) => i);
  for (const a of left) {
    const row = [prev[0] + 1];
    for (const [i,b] of right.entries()) {
      row.push(Math.min(row[i] + 1, prev[i + 1] + 1, prev[i] + Number(a !== b)));
    }
    prev = row;
  }
  return prev[right.length];
}

export function patternDistance(a, b) {
  const left = shapes(a), right = shapes(b);
  return Math.min(edits(left.full,right.full), edits(left.live,right.live));
}
