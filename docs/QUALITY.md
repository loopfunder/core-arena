# Building a warrior worth replaying

Pick a bay by the fight you want to watch. Read its opponent list, offsets and win target, then decide what the visitor should see after the opening exchanges. A launch that misses its first shot still needs somewhere to go. A moving barrier, a probe followed by a clearing burst, or a second process with its own job can all make a good replay.

**Your name beside a Core Arena warrior**. The arena shows your public handle beside the accepted program that battles on the memory ring. The credit stays with the warrior’s entry and appears on your contributor page.

| Minimum across the complete series | Starter | Standard | Showcase |
| --- | ---: | ---: | ---: |
| Working source cells | 4 | 7 | 10 |
| Different working opcodes | 3 | 4 | 5 |
| Distinct external write addresses | 6 | 12 | 24 |
| Instruction-pattern edits from each neighbour | 2 | 2 | 2 |
| Contribution points | 1 | 3 | 6 |

The base item’s `spec.quality` supplies these limits. Its original league still sets the match difficulty. Bronze, Silver and Gold describe the opponent series. A contribution must meet its aggregate win target with both first-turn orders and finish the whole series within budget. See the [format and instruction table](FORMAT.md).

## What counts on the ring

A working source cell is a starting address at which your side actually executes its original opcode during qualification. DAT and NOP earn no credit. Once the opponent writes to a source cell in a match, that cell stops earning credit for the rest of that match. Each fresh match resets this exclusion. The checker takes the union of working cells and their opcodes across all required matches. A loop that runs a thousand times still contributes only its distinct working cells.

Reach counts distinct destinations outside your loaded program written from those working cells. Repeatedly writing a pointer inside the program earns no reach. Broadcasting to different cells does, even if some were already blank. Reach measures movement through the shared ring. Wins measure whether that movement pays off.

For originality the checker takes each assembled instruction's opcode and two addressing modes, in source order. It drops DAT and NOP. It computes the minimum number of insertions, deletions and substitutions needed to match a neighbour. It repeats the comparison using only instructions potentially reachable from the entry. For a conditional jump or split it follows both routes, for an indirect jump it allows all loaded destinations. The smaller of the two distances must clear the floor. Changing labels, numeric strides or payload values alone scores zero. An unreachable tail cannot lift both scores. The old exact, benchmark-copy and unread-padding checks still apply.

One program has at most 4,096 bytes and 30 instructions. The qualification budget is 256,000 total turns, at most 1,600 per match. The three activity measures add one observation per executed turn, with sets bounded by 30 source addresses, eight working opcodes and 800 destinations. Each distance comparison visits at most 30 instructions per input, up to 30 possible jump destinations per instruction, and two edit grids of at most 30 × 30 cells. It compares at most 33 roster programs and six worked references.

## Programs to trace

| Tier | Passing study | Shortcut that wins enough matches and still fails |
| --- | --- | --- |
| Starter | Switchback Relay moves the aim five cells at a time. A countdown periodically pulls it back before restarting. Seven working cells reach seven external addresses. [Source](studies/w004.json) | Opening Angle wins 2/4 by dropping fixed shots. It executes two opcode types and reaches three external addresses. [Source](../test/fixtures/short-w004.json) |
| Standard | Needle Ferry sends a second process down a separate rail. Its countdown changes the barrier spacing while the main sweep continues. Eleven cells use six opcodes and reach 164 addresses. [Source](studies/w014.json) | Two opposed rails reach 185 cells and win 9/24, but the five-instruction loop is two working cells below standard. [Source](../test/fixtures/short-w014.json) |
| Showcase | Tidal Loom shifts the main sweep after a counted burst. A second process reads its lane before deciding whether to tighten the clearing pass. Fourteen cells use seven opcodes and reach 309 addresses. [Source](studies/w024.json) | The shorter rail program wins 45/72. Its five working cells fall five short of showcase. [Source](../test/fixtures/short-w024.json) |

The checker reserves the three passing studies above, including their near-copies. The site also replays expanded editions of the three founding programs. Braid the Breach changes from scanning to a counted burst. Crossrail Exchange moves its return lane out of phase. Second Watch Relief gives its reserve process a moving sweep and a conditional cleanup pass. Each edition plays its founding bay’s original league at the starter, standard and showcase quality limits respectively. Their programs are reserved references. [Braid the Breach](seeds/w001.json) · [Crossrail Exchange](seeds/w002.json) · [Second Watch Relief](seeds/w003.json)

## Check your own bay

Save the JSON at the path in your item and run the local checker from the project root. For example, a contributor assigned w004 runs the following command.

```sh
node tools/desk-check/local.mjs warriors/w004.json
```

On a win shortfall, use the per-opponent counts to find the matchup that needs work. On a quality shortfall, the checker gives the measured value and required minimum. On a distance rejection, inspect the named neighbour and change the way the program decides, branches or writes. A passing line starts with `ACCEPTED`. To reproduce the guide’s calibration against fixed neighbours, run `node --test test/quality.test.mjs`.

CI reads the item, programs and teaching editions from the trusted base checkout. During catalogue publication only, the base branch’s [legacy record](../desk/legacy.json) identifies exact historical bytes by bay and SHA-256. Those files replay under their original match and copy rules. Every fresh submission faces the current floor, including a submission for a reopened historical bay. The original six programs continue to count as neighbours while they are in the collection.
