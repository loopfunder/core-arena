// Original arena programs. These base-branch sources also ship with the replay site.
const benchmark = (title, program) => Object.freeze({ title, program });

export const BENCHMARKS = Object.freeze({
  stride: benchmark('Five-Step Stride', `loop: MOV bomb, @pointer
ADD #5, pointer
JMP loop
pointer: DAT #0, #61
bomb: DAT`),
  needle: benchmark('Copper Needle', 'MOV 0, 1'),
  sweep: benchmark('Low Sweep', `loop: MOV bomb, @pointer
SUB #8, pointer
JMP loop
pointer: DAT #0, #-53
bomb: DAT`),
  fork: benchmark('Split Rivet', `SPL hold
loop: MOV bomb, @pointer
ADD #10, pointer
JMP loop
hold: JMP hold
pointer: DAT #0, #63
bomb: DAT`),
  lantern: benchmark('Lantern Scan', `scan: JMN hit, @pointer
ADD #8, pointer
JMP scan
hit: MOV bomb, @pointer
JMP scan
pointer: DAT #0, #66
bomb: DAT`),
});
