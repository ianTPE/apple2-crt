// A 6502, the NMOS one in the 1983 Apple IIe: the 151 documented opcodes,
// decimal mode as the NMOS part did it (ADC takes N and V from the sum after
// the low digit is adjusted and Z from the binary sum; SBC's flags are all
// binary), the JMP ($xxFF) page-wrap bug, and cycle counts with the
// page-crossing extras. The 105 undocumented opcodes do what the NMOS part
// did (as AppleWin has them): SLO, RLA, SRE, RRA, SAX, LAX, DCP, ISC, the
// immediate oddities, the NOPs that read, and the JAMs that hang it.
//
//   const cpu = createCpu({ read: (a) => byte, write: (a, v) => {} });
//   cpu.pc = 0x300; const cycles = cpu.step();

const C = 1, Z = 2, I = 4, D = 8, B = 16, U = 32, V = 64, N = 128;
export const FLAGS = { C, Z, I, D, B, U, V, N };

// [mnemonic, mode, cycles] by opcode. Modes: imp acc imm zp zpx zpy abs absx
// absy ind izx izy rel. A "+" on the cycles adds one when an index crosses a page.
const OPS = {};
function ops(name, list) {
  for (const entry of list.split(" ")) {
    const [code, mode, cycles] = entry.split(":");
    OPS[parseInt(code, 16)] = { name, mode, cycles: parseInt(cycles), extra: cycles.endsWith("+") };
  }
}
const ALU = (a, b, c, d, e, f, g, h) => `${a}:imm:2 ${b}:zp:3 ${c}:zpx:4 ${d}:abs:4 ${e}:absx:4+ ${f}:absy:4+ ${g}:izx:6 ${h}:izy:5+`;
ops("ADC", ALU("69", "65", "75", "6D", "7D", "79", "61", "71"));
ops("AND", ALU("29", "25", "35", "2D", "3D", "39", "21", "31"));
ops("CMP", ALU("C9", "C5", "D5", "CD", "DD", "D9", "C1", "D1"));
ops("EOR", ALU("49", "45", "55", "4D", "5D", "59", "41", "51"));
ops("LDA", ALU("A9", "A5", "B5", "AD", "BD", "B9", "A1", "B1"));
ops("ORA", ALU("09", "05", "15", "0D", "1D", "19", "01", "11"));
ops("SBC", ALU("E9", "E5", "F5", "ED", "FD", "F9", "E1", "F1"));
ops("STA", "85:zp:3 95:zpx:4 8D:abs:4 9D:absx:5 99:absy:5 81:izx:6 91:izy:6");
const SHIFT = (a, b, c, d, e) => `${a}:acc:2 ${b}:zp:5 ${c}:zpx:6 ${d}:abs:6 ${e}:absx:7`;
ops("ASL", SHIFT("0A", "06", "16", "0E", "1E"));
ops("LSR", SHIFT("4A", "46", "56", "4E", "5E"));
ops("ROL", SHIFT("2A", "26", "36", "2E", "3E"));
ops("ROR", SHIFT("6A", "66", "76", "6E", "7E"));
ops("INC", "E6:zp:5 F6:zpx:6 EE:abs:6 FE:absx:7");
ops("DEC", "C6:zp:5 D6:zpx:6 CE:abs:6 DE:absx:7");
ops("LDX", "A2:imm:2 A6:zp:3 B6:zpy:4 AE:abs:4 BE:absy:4+");
ops("LDY", "A0:imm:2 A4:zp:3 B4:zpx:4 AC:abs:4 BC:absx:4+");
ops("STX", "86:zp:3 96:zpy:4 8E:abs:4");
ops("STY", "84:zp:3 94:zpx:4 8C:abs:4");
ops("CPX", "E0:imm:2 E4:zp:3 EC:abs:4");
ops("CPY", "C0:imm:2 C4:zp:3 CC:abs:4");
ops("BIT", "24:zp:3 2C:abs:4");
for (const [name, code] of [["BPL", "10"], ["BMI", "30"], ["BVC", "50"], ["BVS", "70"],
  ["BCC", "90"], ["BCS", "B0"], ["BNE", "D0"], ["BEQ", "F0"]]) ops(name, `${code}:rel:2`);
ops("JMP", "4C:abs:3 6C:ind:5");
ops("JSR", "20:abs:6");
for (const [name, code, cycles] of [["BRK", "00", 7], ["RTI", "40", 6], ["RTS", "60", 6],
  ["PHP", "08", 3], ["PLP", "28", 4], ["PHA", "48", 3], ["PLA", "68", 4],
  ["CLC", "18", 2], ["SEC", "38", 2], ["CLI", "58", 2], ["SEI", "78", 2], ["CLV", "B8", 2],
  ["CLD", "D8", 2], ["SED", "F8", 2], ["NOP", "EA", 2],
  ["TAX", "AA", 2], ["TXA", "8A", 2], ["TAY", "A8", 2], ["TYA", "98", 2], ["TSX", "BA", 2], ["TXS", "9A", 2],
  ["INX", "E8", 2], ["INY", "C8", 2], ["DEX", "CA", 2], ["DEY", "88", 2]]) ops(name, `${code}:imp:${cycles}`);
export const OPCODES = OPS;

// The undocumented ones, kept apart: the Monitor's L and INSDS2 knew them only
// as ??? of one byte, and so do disassemble() and opcode() here.
const UNDOC = {};
const RMW7 = (a, b, c, d, e, f, g) => `${a}:izx:8 ${b}:zp:5 ${c}:abs:6 ${d}:izy:8 ${e}:zpx:6 ${f}:absy:7 ${g}:absx:7`;
for (const [name, list] of [
  ["SLO", RMW7("03", "07", "0F", "13", "17", "1B", "1F")], ["RLA", RMW7("23", "27", "2F", "33", "37", "3B", "3F")],
  ["SRE", RMW7("43", "47", "4F", "53", "57", "5B", "5F")], ["RRA", RMW7("63", "67", "6F", "73", "77", "7B", "7F")],
  ["DCP", RMW7("C3", "C7", "CF", "D3", "D7", "DB", "DF")], ["ISC", RMW7("E3", "E7", "EF", "F3", "F7", "FB", "FF")],
  ["SAX", "83:izx:6 87:zp:3 8F:abs:4 97:zpy:4"],
  ["LAX", "A3:izx:6 A7:zp:3 AF:abs:4 B3:izy:5+ B7:zpy:4 BF:absy:4+"],
  ["ANC", "0B:imm:2 2B:imm:2"], ["ALR", "4B:imm:2"], ["ARR", "6B:imm:2"], ["XAA", "8B:imm:2"],
  ["LXA", "AB:imm:2"], ["SBX", "CB:imm:2"], ["SBC", "EB:imm:2"],
  ["SHA", "93:izy:6 9F:absy:5"], ["TAS", "9B:absy:5"], ["SHY", "9C:absx:5"], ["SHX", "9E:absy:5"], ["LAS", "BB:absy:4+"],
  ["NOP", "1A:imp:2 3A:imp:2 5A:imp:2 7A:imp:2 DA:imp:2 FA:imp:2 80:imm:2 82:imm:2 89:imm:2 C2:imm:2 E2:imm:2 " +
    "04:zp:3 44:zp:3 64:zp:3 0C:abs:4 14:zpx:4 34:zpx:4 54:zpx:4 74:zpx:4 D4:zpx:4 F4:zpx:4 " +
    "1C:absx:4+ 3C:absx:4+ 5C:absx:4+ 7C:absx:4+ DC:absx:4+ FC:absx:4+"],
  ["JAM", "02:imp:2 12:imp:2 22:imp:2 32:imp:2 42:imp:2 52:imp:2 62:imp:2 72:imp:2 92:imp:2 B2:imp:2 D2:imp:2 F2:imp:2"],
]) {
  for (const entry of list.split(" ")) {
    const [code, mode, cycles] = entry.split(":");
    UNDOC[parseInt(code, 16)] = { name, mode, cycles: parseInt(cycles), extra: cycles.endsWith("+") };
  }
}

export function createCpu({ read, write }) {
  const cpu = { a: 0, x: 0, y: 0, s: 0xff, p: U | I, pc: 0, step, push, pull };
  const read16 = (a) => read(a & 0xffff) | (read((a + 1) & 0xffff) << 8);
  const nz = (v) => { cpu.p = (cpu.p & ~(N | Z)) | (v & N) | (v ? 0 : Z); return v; };
  const flag = (f, on) => { cpu.p = on ? cpu.p | f : cpu.p & ~f; };
  function push(v) { write(0x100 | cpu.s, v & 0xff); cpu.s = (cpu.s - 1) & 0xff; }
  function pull() { cpu.s = (cpu.s + 1) & 0xff; return read(0x100 | cpu.s); }

  function adc(v) {
    const a = cpu.a, c = cpu.p & C;
    if (cpu.p & D) {
      let lo = (a & 0x0f) + (v & 0x0f) + c;
      if (lo > 9) lo += 6;
      let hi = (a >> 4) + (v >> 4) + (lo > 0x0f ? 1 : 0);
      flag(Z, ((a + v + c) & 0xff) === 0);
      flag(N, (hi << 4) & 0x80);
      flag(V, (a ^ (hi << 4)) & ~(a ^ v) & 0x80);
      if (hi > 9) hi += 6;
      flag(C, hi > 0x0f);
      cpu.a = ((hi << 4) | (lo & 0x0f)) & 0xff;
      return;
    }
    const sum = a + v + c;
    flag(V, ~(a ^ v) & (a ^ sum) & 0x80);
    flag(C, sum > 0xff);
    cpu.a = nz(sum & 0xff);
  }
  function sbc(v) {
    const a = cpu.a, borrow = 1 - (cpu.p & C);
    const diff = a - v - borrow;
    if (cpu.p & D) {
      let lo = (a & 0x0f) - (v & 0x0f) - borrow;
      let hi = (a >> 4) - (v >> 4);
      if (lo & 0x10) { lo -= 6; hi--; }
      if (hi & 0x10) hi -= 6;
      flag(V, (a ^ v) & (a ^ diff) & 0x80);
      flag(C, diff >= 0);
      nz(diff & 0xff);
      cpu.a = ((hi << 4) | (lo & 0x0f)) & 0xff;
      return;
    }
    flag(V, (a ^ v) & (a ^ diff) & 0x80);
    flag(C, diff >= 0);
    cpu.a = nz(diff & 0xff);
  }
  const compare = (r, v) => { flag(C, r >= v); nz((r - v) & 0xff); };
  // ARR: AND, then ROR with the carry; its flags and decimal fix-up as AppleWin has them.
  function arr(t) {
    let v = (t | ((cpu.p & C) << 8)) >> 1;
    if (cpu.p & D) {
      flag(N, cpu.p & C); flag(Z, !(v & 0xff)); flag(V, (v ^ t) & 0x40);
      if ((v & 0x0f) + (v & 0x01) > 0x05) v = (v & 0xf0) | ((v + 0x06) & 0x0f);
      const fix = (v & 0xf0) + (v & 0x10) > 0x50;
      if (fix) v = (v & 0x0f) | ((v + 0x60) & 0xf0);
      flag(C, fix);
      cpu.a = v & 0xff;
      return;
    }
    cpu.a = nz(v & 0xff);
    flag(C, v & 0x40);
    flag(V, (v & 0x40) ^ ((v & 0x20) << 1));
  }

  // Runs one instruction; returns the cycles it took.
  function step() {
    const code = read(cpu.pc);
    const op = OPS[code] ?? UNDOC[code];
    cpu.pc = (cpu.pc + 1) & 0xffff;
    let cycles = op.cycles, addr = 0, crossed = false, base = 0;
    switch (op.mode) {
      case "imm": addr = cpu.pc; cpu.pc = (cpu.pc + 1) & 0xffff; break;
      case "zp": addr = read(cpu.pc); cpu.pc = (cpu.pc + 1) & 0xffff; break;
      case "zpx": addr = (read(cpu.pc) + cpu.x) & 0xff; cpu.pc = (cpu.pc + 1) & 0xffff; break;
      case "zpy": addr = (read(cpu.pc) + cpu.y) & 0xff; cpu.pc = (cpu.pc + 1) & 0xffff; break;
      case "abs": addr = read16(cpu.pc); cpu.pc = (cpu.pc + 2) & 0xffff; break;
      case "absx": case "absy": {
        base = read16(cpu.pc);
        cpu.pc = (cpu.pc + 2) & 0xffff;
        addr = (base + (op.mode === "absx" ? cpu.x : cpu.y)) & 0xffff;
        crossed = (base & 0xff00) !== (addr & 0xff00);
        break;
      }
      case "ind": {                  // JMP ($xxFF) takes the high byte from $xx00
        const ptr = read16(cpu.pc);
        addr = read(ptr) | (read((ptr & 0xff00) | ((ptr + 1) & 0xff)) << 8);
        break;
      }
      case "izx": {
        const zp = (read(cpu.pc) + cpu.x) & 0xff;
        cpu.pc = (cpu.pc + 1) & 0xffff;
        addr = read(zp) | (read((zp + 1) & 0xff) << 8);
        break;
      }
      case "izy": {
        const zp = read(cpu.pc);
        cpu.pc = (cpu.pc + 1) & 0xffff;
        base = read(zp) | (read((zp + 1) & 0xff) << 8);
        addr = (base + cpu.y) & 0xffff;
        crossed = (base & 0xff00) !== (addr & 0xff00);
        break;
      }
      case "rel": {
        const offset = read(cpu.pc);
        cpu.pc = (cpu.pc + 1) & 0xffff;
        addr = (cpu.pc + (offset < 0x80 ? offset : offset - 0x100)) & 0xffff;
        break;
      }
    }
    if (op.extra && crossed) cycles++;
    const branch = (taken) => {
      if (!taken) return;
      cycles += (cpu.pc & 0xff00) !== (addr & 0xff00) ? 2 : 1;
      cpu.pc = addr;
    };
    // Read-modify-write on memory or, for "acc", on A.
    const modify = (fn) => {
      if (op.mode === "acc") cpu.a = nz(fn(cpu.a) & 0xff);
      else write(addr, nz(fn(read(addr)) & 0xff));
    };
    switch (op.name) {
      case "LDA": cpu.a = nz(read(addr)); break;
      case "LDX": cpu.x = nz(read(addr)); break;
      case "LDY": cpu.y = nz(read(addr)); break;
      case "STA": write(addr, cpu.a); break;
      case "STX": write(addr, cpu.x); break;
      case "STY": write(addr, cpu.y); break;
      case "ADC": adc(read(addr)); break;
      case "SBC": sbc(read(addr)); break;
      case "AND": cpu.a = nz(cpu.a & read(addr)); break;
      case "ORA": cpu.a = nz(cpu.a | read(addr)); break;
      case "EOR": cpu.a = nz(cpu.a ^ read(addr)); break;
      case "CMP": compare(cpu.a, read(addr)); break;
      case "CPX": compare(cpu.x, read(addr)); break;
      case "CPY": compare(cpu.y, read(addr)); break;
      case "BIT": { const v = read(addr); flag(Z, !(cpu.a & v)); flag(N, v & N); flag(V, v & V); break; }
      case "ASL": modify((v) => { flag(C, v & 0x80); return v << 1; }); break;
      case "LSR": modify((v) => { flag(C, v & 1); return v >> 1; }); break;
      case "ROL": modify((v) => { const c = cpu.p & C; flag(C, v & 0x80); return (v << 1) | c; }); break;
      case "ROR": modify((v) => { const c = cpu.p & C; flag(C, v & 1); return (v >> 1) | (c << 7); }); break;
      case "INC": modify((v) => v + 1); break;
      case "DEC": modify((v) => v - 1); break;
      case "INX": cpu.x = nz((cpu.x + 1) & 0xff); break;
      case "INY": cpu.y = nz((cpu.y + 1) & 0xff); break;
      case "DEX": cpu.x = nz((cpu.x - 1) & 0xff); break;
      case "DEY": cpu.y = nz((cpu.y - 1) & 0xff); break;
      case "TAX": cpu.x = nz(cpu.a); break;
      case "TXA": cpu.a = nz(cpu.x); break;
      case "TAY": cpu.y = nz(cpu.a); break;
      case "TYA": cpu.a = nz(cpu.y); break;
      case "TSX": cpu.x = nz(cpu.s); break;
      case "TXS": cpu.s = cpu.x; break;
      case "PHA": push(cpu.a); break;
      case "PHP": push(cpu.p | B | U); break;
      case "PLA": cpu.a = nz(pull()); break;
      case "PLP": cpu.p = (pull() & ~B) | U; break;
      case "BPL": branch(!(cpu.p & N)); break;
      case "BMI": branch(cpu.p & N); break;
      case "BVC": branch(!(cpu.p & V)); break;
      case "BVS": branch(cpu.p & V); break;
      case "BCC": branch(!(cpu.p & C)); break;
      case "BCS": branch(cpu.p & C); break;
      case "BNE": branch(!(cpu.p & Z)); break;
      case "BEQ": branch(cpu.p & Z); break;
      case "JMP": cpu.pc = addr; break;
      case "JSR": { const back = (cpu.pc - 1) & 0xffff; push(back >> 8); push(back); cpu.pc = addr; break; }
      case "RTS": { const lo = pull(); cpu.pc = (((pull() << 8) | lo) + 1) & 0xffff; break; }
      case "RTI": { cpu.p = (pull() & ~B) | U; const lo = pull(); cpu.pc = (pull() << 8) | lo; break; }
      case "BRK": {
        const back = (cpu.pc + 1) & 0xffff;   // BRK skips a padding byte
        push(back >> 8); push(back); push(cpu.p | B | U);
        cpu.p |= I;
        cpu.pc = read16(0xfffe);
        break;
      }
      case "CLC": cpu.p &= ~C; break;
      case "SEC": cpu.p |= C; break;
      case "CLI": cpu.p &= ~I; break;
      case "SEI": cpu.p |= I; break;
      case "CLV": cpu.p &= ~V; break;
      case "CLD": cpu.p &= ~D; break;
      case "SED": cpu.p |= D; break;
      case "NOP": if (op.mode !== "imp" && op.mode !== "imm") read(addr); break;   // the undocumented ones read
      // Undocumented: a shift or a step on memory, then on A.
      case "SLO": { const v = read(addr); flag(C, v & 0x80); const r = (v << 1) & 0xff; write(addr, r); cpu.a = nz(cpu.a | r); break; }
      case "RLA": { const v = read(addr), r = ((v << 1) | (cpu.p & C)) & 0xff; flag(C, v & 0x80); write(addr, r); cpu.a = nz(cpu.a & r); break; }
      case "SRE": { const v = read(addr); flag(C, v & 1); const r = v >> 1; write(addr, r); cpu.a = nz(cpu.a ^ r); break; }
      case "RRA": { const v = read(addr), r = (v >> 1) | ((cpu.p & C) << 7); flag(C, v & 1); write(addr, r); adc(r); break; }
      case "DCP": { const r = (read(addr) - 1) & 0xff; write(addr, r); compare(cpu.a, r); break; }
      case "ISC": { const r = (read(addr) + 1) & 0xff; write(addr, r); sbc(r); break; }
      case "SAX": write(addr, cpu.a & cpu.x); break;
      case "LAX": cpu.a = cpu.x = nz(read(addr)); break;
      case "ANC": cpu.a = nz(cpu.a & read(addr)); flag(C, cpu.a & N); break;
      case "ALR": { const v = cpu.a & read(addr); flag(C, v & 1); cpu.a = nz(v >> 1); break; }
      case "ARR": arr(cpu.a & read(addr)); break;
      case "XAA": cpu.a = nz(cpu.x & read(addr)); break;
      case "LXA": cpu.a = cpu.x = nz((cpu.a | 0xee) & read(addr)); break;
      case "SBX": { const t = cpu.a & cpu.x, v = read(addr); flag(C, t >= v); cpu.x = nz((t - v) & 0xff); break; }
      case "LAS": cpu.a = cpu.x = cpu.s = nz(read(addr) & cpu.s); break;
      // Stores ANDed with the base address's high byte plus one; crossing a
      // page, that value is the high byte written to.
      case "SHA": case "SHX": case "SHY": case "TAS": {
        if (op.name === "TAS") cpu.s = cpu.a & cpu.x;
        const r = { SHA: cpu.a & cpu.x, SHX: cpu.x, SHY: cpu.y, TAS: cpu.s }[op.name] & (((base >> 8) + 1) & 0xff);
        write(crossed ? (r << 8) | (addr & 0xff) : addr, r);
        break;
      }
      case "JAM": cpu.pc = (cpu.pc - 1) & 0xffff; break;               // hangs on itself until RESET
    }
    return cycles;
  }
  return cpu;
}

// An opcode's mnemonic and addressing mode, or null for an undocumented one.
export function opcode(op) { const o = OPS[op & 0xff]; return o ? { name: o.name, mode: o.mode } : null; }

// One instruction as the Monitor's L lists it: "0300-   A9 01       LDA   #$01".
// Returns the text and the instruction's length.
export function disassemble(read, at) {
  const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, "0");
  const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, "0");
  const op = OPS[read(at)];
  const size = !op ? 1 : { imp: 1, acc: 1, imm: 2, zp: 2, zpx: 2, zpy: 2, izx: 2, izy: 2, rel: 2 }[op.mode] ?? 3;
  const bytes = Array.from({ length: size }, (_, k) => read((at + k) & 0xffff));
  const b1 = bytes[1] ?? 0, w = b1 | ((bytes[2] ?? 0) << 8);
  const operand = !op ? "" : {
    imp: "", acc: "", imm: `#$${hex2(b1)}`, zp: `$${hex2(b1)}`, zpx: `$${hex2(b1)},X`, zpy: `$${hex2(b1)},Y`,
    abs: `$${hex4(w)}`, absx: `$${hex4(w)},X`, absy: `$${hex4(w)},Y`, ind: `($${hex4(w)})`,
    izx: `($${hex2(b1)},X)`, izy: `($${hex2(b1)}),Y`,
    rel: `$${hex4((at + 2 + (b1 < 0x80 ? b1 : b1 - 0x100)) & 0xffff)}`,
  }[op.mode];
  const text = `${hex4(at)}-   ${bytes.map(hex2).join(" ").padEnd(12)}${op ? op.name : "???"}${operand ? "   " + operand : ""}`;
  return { text, size };
}
