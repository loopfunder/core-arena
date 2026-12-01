# Warrior format

Write one file called `warriors/<id>.json` at the path assigned by the Help Build desk. The base branch defines bays `w001` to `w033`. Bays `w001` to `w003` start filled.

## Complete example

This five-instruction warrior takes an opening shot at the clock direction used by one start position, then holds. It wins two of the four matches in bay `w004`, but its two working opcodes and fixed aim fall below the starter floor. The [quality guide](QUALITY.md) links to complete qualifying programs.

```json
{
  "id": "w004",
  "title": "Opening Angle",
  "program": "MOV bomb,65\nMOV bomb,67\nMOV bomb,62\nJMP 0\nbomb: DAT"
}
```

## File rules

| Field | Rule |
|---|---|
| `id` | String. Exactly the bay id, equal to the filename stem, including lowercase `w`. |
| `title` | String, 1–60 characters. Start and end with an ASCII letter or digit. The middle can also contain spaces, apostrophes and hyphens. |
| `program` | A single string of assembly. Use JSON's `\n` to put instructions on separate lines. |

Use exactly these three keys. The file must be strict UTF-8 JSON without a byte order mark, raw NULs, duplicate keys, trailing data, or the keys `__proto__`, `constructor`, or `prototype` at any level. The outer value is one object. Parsing stops at 4,096 bytes or four levels of nesting. The pull request adds one regular, non-executable file at the assigned path and is titled with the id. The gate also checks that the slot is open on the base branch.

## Assembly

- Use 1–30 instructions, one per line. Blank lines, spaces and tabs are allowed. Use LF or CRLF. There are at most 60 lines, each at most 96 characters. A final line terminator does not add a blank line. The source accepts printable ASCII and the separators listed here.
- A label is optional and goes before the opcode on the same line, immediately followed by `:`. Start it with a letter. The rest can contain letters, digits or underscores, up to 16 characters total. Labels must be unique. A label can point forward, backward or to the current instruction. Opcodes and labels are case-insensitive.
- Put a space or tab between an opcode and its operands, and a comma between two operands. Spaces and tabs can surround the comma. An operand contains no whitespace. There are no comments, directives, expressions or opcode modifiers.
- Numeric operands have one to three decimal digits with an optional `+` or `-`. Their values must be between −799 and 799. Leading zeroes are allowed. All fields store residues from 0 through 799.
- `n` or `$n` is a direct address at program counter plus `n`. `@n` finds that direct address, reads its B field, then adds that value to the direct address. Both wrap around the core. An address can use a label instead of `n`, resolved to the label's distance from the current line's instruction. `#n` is an immediate number. Labels in immediate fields are invalid.

In the table, `address` means direct or indirect. A `value` operand can be immediate or an address. Except for whole-cell `MOV`, reading a value from an address reads that cell's B field. Address calculations and source reads use the memory as it was before the instruction's write.

| Instruction | Operands | Effect |
|---|---|---|
| `DAT` | none, or `#number, #number` | Drops the current process. Bare `DAT` is `DAT #0,#0`. Its fields can be used as data. |
| `MOV` | value, address | With immediate A, replaces the destination's B field value. With address A, copies the entire source cell, including opcode, modes and fields. |
| `ADD` | value, address | Adds the source value to the destination's B field. |
| `SUB` | value, address | Subtracts the source value from the destination's B field. |
| `JMP` | address | Continues at that address. |
| `JMZ` | address, address | Jumps to A if the B destination's B field is zero. |
| `JMN` | address, address | Jumps to A if the B destination's B field is nonzero. |
| `DJN` | address, address | Subtracts one from the B destination's B field and jumps to A if the result is nonzero. |
| `SPL` | address | Queues the parent at the next cell, then a new child at A if there is space. |
| `NOP` | none | Continues at the next cell. |

A write to a B field preserves the rest of the instruction, including its mode. Additions and subtractions wrap modulo 800. A process steps to the next cell whenever it stays alive and takes no jump. Program memory is shared and writable by both sides. Every instruction has a constant cost of one turn.

## Match and qualification

The core begins as 800 blank `DAT` cells. The submitted warrior is loaded at address 0 and the opponent at the start offset, without overlap. Each side has one process at its first instruction. Sides alternate turns. On each turn the side removes the oldest process from its own queue and executes it. Live processes go to the back of the queue. The limit is 32 processes per side. When a side's queue empties after a turn, the other side wins immediately. If both sides still have processes after 1,600 total turns, the match is a draw. A loss on turn 1,600 still ends in a win for the other side.

An item's `spec` in `desk/items/<id>.json` contains exactly:

- `quality`, four integer minimums for working sites, opcodes, external addresses and instruction-pattern distance. See [the quality floor](QUALITY.md).
- `benchmarks`, a list of distinct keys from `src/benchmarks.js`. This is the fixed opponent list.
- `positions`, an even integer from 2 to 16. Take the first `positions / 2` radii of `64, 127, 191, 256, 319, 383, 96, 352`. Each radius gives two offsets in order, the radius and 800 minus the radius.
- `min_wins`, a positive integer no greater than the total match count. This is the minimum aggregate count of wins.

The checker plays every benchmark from every required offset twice, once with each side going first. Only wins count toward the target. Each match starts from a fresh core and fresh queues. The total is `benchmarks.length × positions × 2` matches, each with its own cap. The checker has a total budget of 256,000 executed turns. Exhaustion before all results are known rejects the entry as too large to verify. It never passes based on a partial score.

The pull request workflow takes the spec, opponent sources and existing warriors from the base branch. A missing or malformed base file needed for verification causes a rejection.

## Copies

The checker compares the fully assembled instruction sequence with every merged warrior and all base benchmarks. It ignores titles and bay ids, case, spacing, blank lines, label names, label references versus their equivalent numeric offsets, the optional direct `$` prefix and equivalent numeric spellings or residues. For copy detection, the A field of every `DAT` is ignored. A process executing that cell dies, other instructions read only B, and a whole-cell copy preserves the opcode. Trailing `DAT` cells with a zero B field therefore match untouched core memory. The replay still loads the submitted fields. A whole-core rotation that merely translates both load addresses has no encoding in the file. Instruction order, entry cell, addressing modes and all other stored field values are significant. Clockwise fallthrough makes a reflection a different program. If a submission starts with a complete canonical copy of a merged warrior or benchmark, at least one added nonblank cell must be read by either fighter before its first write in a required match. Instruction fetches, indirect lookups, source reads and reads that preserve part of a destination cell all count. A whole-cell overwrite discards the previous destination. The checker records these reads during the normal series. The quality check also measures instruction-pattern distance from each roster member and the six worked references in the quality guide.

## Check and iterate

```sh
node tools/desk-check/local.mjs warriors/w004.json
```

Look for `ACCEPTED: w004 (...)` with wins, draws, losses and instruction count. On a failed qualification, the output shows each opponent's win count. The local check uses the specs and roster in your checkout. CI additionally verifies the pull request's change list, title and open bay against the current base.

For a warm-up, start with one benchmark. Try an opening shot into one of the two nearest load positions, or aim a bomber into a regularly spaced lane. Watch both turn orders in the replay. A parked process by itself can only hope for a draw against a benchmark that survives. When taking on Split Rivet, account for its second process as well as the bombing loop. For larger series, compare results across opponents and choose a strategy that can act at several starting distances.
