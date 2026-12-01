// Core Arena's instruction set and deterministic simulator, shared by Node and the browser.
export const CORE_SIZE = 800;
export const TURN_LIMIT = 1600;
export const PROCESS_LIMIT = 32;
export const MAX_INSTRUCTIONS = 30;
export const MAX_POSITIONS = 16;

const SIGNATURES = Object.freeze({
  DAT: 'ii', MOV: 'va', ADD: 'va', SUB: 'va', JMP: 'a',
  JMZ: 'aa', JMN: 'aa', DJN: 'aa', SPL: 'a', NOP: '',
});
const BLANK = Object.freeze(['DAT', '#', 0, '#', 0]);
const numberPattern = /^[+-]?[0-9]{1,3}$/;
const labelPattern = /^[A-Z][A-Z0-9_]{0,15}$/;
const linePattern = /^(?:([A-Z][A-Z0-9_]{0,15}):[ \t]*)?([A-Z]+)(?:[ \t]+(.+))?$/;

export function wrap(value) {
  return ((value % CORE_SIZE) + CORE_SIZE) % CORE_SIZE;
}

function assembleOperand(token, kind, at, labels, fail) {
  const prefix = token[0];
  const mode = prefix === '#' || prefix === '@' ? prefix : '$';
  const value = prefix === '#' || prefix === '@' || prefix === '$' ? token.slice(1) : token;
  if (kind === 'i' && mode !== '#') fail('DAT fields must be immediate numbers, such as #0');
  if (kind === 'a' && mode === '#') fail('this operand needs a direct or indirect address');
  if (numberPattern.test(value)) {
    const number = Number(value);
    if (Math.abs(number) >= CORE_SIZE) fail('operands must be between -799 and 799');
    return [mode, wrap(number)];
  }
  if (mode === '#') fail('an immediate operand needs a signed or unsigned decimal number');
  if (!labelPattern.test(value)) fail('an address needs a label or a signed or unsigned decimal offset');
  if (!labels.has(value)) fail('unknown label; declare it on an instruction line');
  return [mode, wrap(labels.get(value) - at)];
}

export function assemble(source) {
  if (typeof source !== 'string') throw new Error('program must be text');
  // LF and CRLF plus at most 60 lines of at most 96 ASCII characters each.
  if (source.length > 5880) throw new Error('program exceeds the 60 lines of 96 characters limit');
  const lines = source.replaceAll('\r\n', '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length > 60) throw new Error('program allows at most 60 lines');
  const labels = new Map();
  const pending = [];
  for (const [i, raw] of lines.entries()) {
    const fail = (message) => { throw new Error(`program line ${i + 1}: ${message}`); };
    if (raw.length > 96) fail('use at most 96 characters per line');
    if (/[^\t\x20-\x7e]/.test(raw)) fail('use printable ASCII, spaces or tabs with LF or CRLF line endings');
    if (!raw.trim()) continue;
    const match = linePattern.exec(raw.trim().toUpperCase());
    if (!match) fail('expected an instruction with an optional label on the same line');
    const [, label, opcode, rest] = match;
    if (!Object.hasOwn(SIGNATURES, opcode)) fail('unknown opcode; see the instruction table');
    if (label) {
      if (labels.has(label)) fail('duplicate label; give each label a unique name');
      labels.set(label, pending.length);
    }
    if (pending.length === MAX_INSTRUCTIONS) fail(`use at most ${MAX_INSTRUCTIONS} instructions`);
    const operands = rest?.split(',').map((part) => part.trim()) ?? [];
    const signature = SIGNATURES[opcode];
    const arity = opcode === 'DAT' && operands.length === 0 ? 0 : signature.length;
    if (operands.length !== arity || operands.includes('')) {
      fail(`expected ${arity} operand${arity === 1 ? '' : 's'}${opcode === 'DAT' ? ' (or two immediate fields)' : ''}`);
    }
    pending.push({ opcode, operands, signature, fail });
  }
  if (!pending.length) throw new Error('program must contain at least one instruction');
  return pending.map(({ opcode, operands, signature, fail }, at) => Object.freeze([
    opcode,
    ...assembleOperandOrZero(operands[0], signature[0], at, labels, fail),
    ...assembleOperandOrZero(operands[1], signature[1], at, labels, fail),
  ]));
}

function assembleOperandOrZero(token, kind, at, labels, fail) {
  return token === undefined ? ['#', 0] : assembleOperand(token, kind, at, labels, fail);
}

export function programKey(program) {
  // DAT never executes A, and other instructions can read or modify only B.
  // Whole-cell MOV preserves the opcode, so copying DAT cannot expose A either.
  const cells = program.map(cell => cell[0] === 'DAT' ? ['DAT', '#', 0, '#', cell[4]] : cell);
  while (cells.length && cells.at(-1)[0] === 'DAT' && cells.at(-1)[4] === 0) cells.pop();
  return JSON.stringify(cells);
}

const RADII = [64, 127, 191, 256, 319, 383, 96, 352];

export function offsetsFor(positions) {
  if (!Number.isInteger(positions) || positions < 2 || positions > MAX_POSITIONS || positions % 2) {
    throw new RangeError('positions must be an even integer from 2 to 16');
  }
  return RADII.slice(0, positions / 2).flatMap((radius) => [radius, CORE_SIZE - radius]);
}

class ProcessQueue {
  #cells = new Uint16Array(PROCESS_LIMIT);
  #head = 0;
  size = 0;

  constructor(start) {
    this.add(start);
  }

  remove() {
    const pc = this.#cells[this.#head];
    this.#head = (this.#head + 1) % PROCESS_LIMIT;
    this.size--;
    return pc;
  }

  add(pc) {
    if (this.size >= PROCESS_LIMIT) return;
    this.#cells[(this.#head + this.size) % PROCESS_LIMIT] = pc;
    this.size++;
  }

  next() {
    return this.size === 0 ? null : this.#cells[this.#head];
  }
}

function address(read, pc, mode, field) {
  const pointer = wrap(pc + field);
  return mode === '@' ? wrap(pointer + read(pointer)[4]) : pointer;
}

function withB(cell, value) {
  return [cell[0], cell[1], cell[2], cell[3], wrap(value)];
}

// The return value is the destination of a write, or null. All operands read
// pre-write memory. No instruction recursively executes another instruction.
function execute(memory, read, queue, pc) {
  const [op, aMode, aField, bMode, bField] = read(pc);
  const next = wrap(pc + 1);
  if (op === 'DAT') return null;
  if (op === 'NOP') {
    queue.add(next);
    return null;
  }

  const a = aMode === '#' ? aField : address(read, pc, aMode, aField);
  if (op === 'JMP') {
    queue.add(a);
    return null;
  }
  if (op === 'SPL') {
    queue.add(next);
    queue.add(a);
    return null;
  }

  const b = address(read, pc, bMode, bField);
  if (op === 'MOV' && aMode !== '#') {
    memory[b] = read(a);
    queue.add(next);
    return b;
  }
  const target = read(b);

  switch (op) {
    case 'JMZ':
    case 'JMN':
      queue.add((target[4] === 0) === (op === 'JMZ') ? a : next);
      return null;
    case 'DJN': {
      const changed = withB(target, target[4] - 1);
      memory[b] = changed;
      queue.add(changed[4] === 0 ? next : a);
      return b;
    }
    case 'MOV':
      memory[b] = withB(target, a);
      break;
    case 'ADD':
      memory[b] = withB(target, target[4] + (aMode === '#' ? a : read(a)[4]));
      break;
    case 'SUB':
      memory[b] = withB(target, target[4] - (aMode === '#' ? a : read(a)[4]));
      break;
    default:
      throw new Error('unrecognised assembled instruction');
  }
  queue.add(next);
  return b;
}

export function createMatch(a, b, { offset, first = 0, turnLimit = TURN_LIMIT, initialReads } = {}) {
  if (!Number.isInteger(offset) || offset < MAX_INSTRUCTIONS || offset > CORE_SIZE - MAX_INSTRUCTIONS) {
    throw new RangeError('offset must leave room for both starting programs');
  }
  if (first !== 0 && first !== 1) throw new RangeError('first must be 0 or 1');
  if (!Number.isInteger(turnLimit) || turnLimit < 1 || turnLimit > TURN_LIMIT) {
    throw new RangeError(`turn limit must be 1 to ${TURN_LIMIT}`);
  }
  for (const program of [a, b]) {
    if (!Array.isArray(program) || program.length < 1 || program.length > MAX_INSTRUCTIONS) {
      throw new RangeError('both programs must be assembled warriors of 1 to 30 instructions');
    }
  }

  const memory = Array(CORE_SIZE).fill(BLANK);
  // Copy checks can collect which submitted cells were read before their
  // first write in any match. A whole-cell move does not read its destination.
  const changed = initialReads && new Uint8Array(a.length);
  const read = initialReads ? (pc) => {
    if (pc < a.length && !changed[pc]) initialReads[pc] = 1;
    return memory[pc];
  } : (pc) => memory[pc];
  const owners = new Uint8Array(CORE_SIZE);
  const queues = [new ProcessQueue(0), new ProcessQueue(offset)];
  for (const [side, program] of [a, b].entries()) {
    const start = side === 0 ? 0 : offset;
    for (const [i, cell] of program.entries()) {
      memory[start + i] = cell;
      if (cell.some((value, field) => value !== BLANK[field])) owners[start + i] = side + 1;
    }
  }

  let nextSide = first;
  let turns = 0;
  let outcome = null;

  return {
    get turns() { return turns; },
    get outcome() { return outcome; },
    processCounts: () => queues.map((queue) => queue.size),
    nextAddresses: () => queues.map((queue) => queue.next()),
    ownerAt: (index) => owners[index],
    cellAt: (index) => Object.freeze([...memory[index]]),
    step() {
      if (outcome !== null) return null;
      const side = nextSide;
      const queue = queues[side];
      const pc = queue.remove();
      const opcode = memory[pc][0];
      const written = execute(memory, read, queue, pc);
      if (written !== null) {
        owners[written] = side + 1;
        if (changed && written < changed.length) changed[written] = 1;
      }
      nextSide = 1 - side;
      turns++;
      if (queue.size === 0) outcome = side === 0 ? 'B' : 'A';
      else if (turns === turnLimit) outcome = 'draw';
      return { side, pc, opcode, written, outcome };
    },
    run() {
      // Every iteration takes one turn and step guarantees a terminal outcome by turnLimit.
      for (let i = turns; i < turnLimit && outcome === null; i++) this.step();
      return outcome;
    },
  };
}
