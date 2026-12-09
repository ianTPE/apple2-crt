// The Disk II controller in slot 6 and its drive 1, at the level of the bits
// on the disk: what copy-protected disks need, since their own code reads
// the drive. Its soft switches are $C0E0-$C0EF:
//   $C0E0-$C0E7  the stepper motor's four phase magnets, off (even) and on (odd)
//   $C0E8/$C0E9  motor off / on        $C0EA/$C0EB  drive 1 / drive 2
//                (off keeps the disk turning another second, as the card's
//                timer did: DOS reads on without waiting for it to spin up)
//   $C0EC/$C0ED  Q6 off / on           $C0EE/$C0EF  Q7 off / on
// With Q6 and Q7 off, reading an even address gives the data latch: the bits
// passing the head shift in, one every 4 cycles (4 microseconds), and a
// nibble is ready once its top bit is set. With Q6 on and Q7 off it gives
// the write-protect sense in the top bit. With Q7 on the drive writes: a byte
// written to $C08D/$C08F ($C0ED/$C0EF here) with Q6 on goes into the latch
// and out to the disk most significant bit first, a bit every 4 cycles, while
// Q6 is off (AppleWin's DataLoadWriteWOZ and DataShiftWriteWOZ); a protected
// disk only turns.
//
//   const drive = createDiskII({ cycles: () => cpuCycles });
//   drive.insert(readWoz(bytes)); drive.io(0xc0ec)   // read the latch
//   drive.io(0xc0ef); drive.io(0xc0ed, true, 0xd5)  // write mode: load $D5

// After motor off, the card keeps the drive on for about a second
// (Understanding the Apple IIe, p. 9-13; AppleWin's SPINNING_CYCLES).
const SPIN_DOWN = 1000000;

export function createDiskII({ cycles, random = Math.random } = {}) {
  let disk = null;
  let quarter = 0;               // the head, in quarter tracks (0 to 159)
  let magnets = 0;               // the phases that are on, a bit each
  let motor = false, drive2 = false, q6 = false, q7 = false;
  let offAt = -Infinity;         // the cycle the motor was switched off
  let latch = 0;                 // what the 6502 reads
  let shifter = 0;               // the bits coming in behind a nibble the latch holds
  let hold = 0;                  // bit cells the latch keeps its nibble yet
  let fresh = false;             // a nibble came in that the boot ROM hasn't had
  let position = 0;              // the bit under the head on this track
  let last = 0;                  // the cycle the disk was last brought up to
  let zeros = 0;                 // zero bits in a row: after three the drive reads noise
  let writeReg = 0, writeLeft = 0; // the byte going out to the disk, its top bit first, and its bits still to go
  let dirty = false;             // a bit has been written to the disk
  let writeBlocked = false;      // a write was attempted while write-protected

  const track = () => (disk && !drive2 ? disk.track(quarter) : null);

  // Phase magnet k sits over quarter tracks 2k, 2k + 8, ... The head moves
  // to the magnets that are on near it (two neighbours on: between them, a
  // quarter track); one on the far side, four quarter tracks away, can't pull it.
  function step() {
    let pull = 0, on = 0;
    for (let k = 0; k < 4; k++) {
      if (!(magnets & (1 << k))) continue;
      let d = (((2 * k - quarter) % 8) + 8) % 8;
      if (d > 4) d -= 8;
      if (d === 4) continue;
      pull += d; on++;
    }
    if (!on) return;
    const before = track();
    quarter = Math.max(0, Math.min(159, quarter + Math.round(pull / on)));
    const after = track();
    if (before !== after && before && after) position = Math.floor(position * after.length / before.length);
  }

  // One bit cell passes the head.
  function shift() {
    const t = track();
    if (q7) {
      // Writing: the head reads nothing. With Q6 off the byte last loaded
      // goes out, its top bit first, a bit a cell, then zeros; with Q6 on
      // (the next byte being loaded) or a protected disk, the disk just turns.
      if (t) {
        if (!q6 && !disk.writeProtected) {
          t.bits[position] = writeLeft ? (writeReg >> 7) & 1 : 0;
          if (writeLeft) { writeReg = (writeReg << 1) & 0xff; writeLeft--; }
          dirty = true;
        }
        position = (position + 1) % t.length;
      }
      return;
    }
    let bit;
    if (t) {
      bit = t.bits[position];
      position = (position + 1) % t.length;
      zeros = bit ? 0 : zeros + 1;
      if (zeros > 3) bit = random() < 0.3 ? 1 : 0;   // too long without flux: the amplifier's noise
    } else {
      bit = random() < 0.3 ? 1 : 0;
    }
    // A full nibble stays in the latch while 0 bits follow it, and for two
    // bit cells after the first 1 (as AppleWin has the sequencer: GH#662).
    // Protection reads one nibble twice on the strength of those 0s.
    shifter = ((shifter << 1) | bit) & 0xff;
    if (hold) { hold = shifter ? hold - 1 : 2; if (hold) return; }
    latch = shifter;
    if (latch & 0x80) { hold = 2; shifter = 0; fresh = true; }
  }

  // Brings the spinning disk up to now.
  function spin() {
    const now = cycles();
    const until = motor ? now : Math.min(now, offAt + SPIN_DOWN);
    if (until <= last) { last = now; return; }
    let cells = Math.floor((until - last) / 4);
    last += cells * 4;
    const t = track();
    if (t && !q7 && cells > t.length * 2) cells = t.length + (cells % t.length);   // spun round unseen
    for (; cells > 0; cells--) shift();
    if (until < now) last = now;            // it has stopped
  }

  // The sequencer's four states, from Q7 and Q6 as the soft switches left
  // them (AppleWin's SEQUENCER_FUNCTION): reading, shifting a byte out to the
  // disk, checking the write-protect switch, loading a byte to write.
  const state = () => (q7 ? 1 : 0) | (q6 ? 2 : 0);
  const READING = 0, SHIFTING = 1, PROTECT = 2, LOADING = 3;

  // An access, as AppleWin's IORead and IOWrite have it. The disk's time is
  // used up only where the sequencer does something: a byte going out goes on
  // for as long as the disk has turned since the last access that used it, so
  // the access that only switches Q6 off after a load takes none of it.
  function io(a, write = false, value = 0) {
    const k = a & 0x0f;
    const before = state();
    if (before === SHIFTING || k < 8) spin();               // the stepper moves the head: the old track is brought up to now first
    if (k < 8) { magnets = k & 1 ? magnets | (1 << (k >> 1)) : magnets & ~(1 << (k >> 1)); step(); }
    else if (k === 8) { if (motor) offAt = cycles(); motor = false; }
    else if (k === 9) motor = true;
    else if (k === 10) drive2 = false;
    else if (k === 11) drive2 = true;
    else if (k === 12) q6 = false;
    else if (k === 13) {
      // $C08D, while the disk turns, puts the write protect switch in the
      // latch and starts the sequencer over (AppleWin's LoadWriteProtect, from
      // UTAIIe 9-21): the next read waits for a nibble off the disk, not the
      // one already there. Stickybear's RWTS does it before a data field.
      q6 = true;
      if (motor || cycles() < offAt + SPIN_DOWN) { spin(); latch = disk?.writeProtected ? 0xff : 0; shifter = 0; hold = 0; }
    }
    else if (k === 14) q7 = false;
    else if (k === 15) q7 = true;
    const now = state();
    if (before === PROTECT && now !== PROTECT) spin();      // out of the check: the disk has turned on
    if (write) {
      // The sequencer's load: the byte into the latch and into the shift
      // register that sends it to the disk.
      if (now === LOADING) {
        spin();
        latch = value;
        if (disk && !disk.writeProtected) { writeReg = value; writeLeft = 8; }
        else if (disk && disk.writeProtected) writeBlocked = true;
      }
      return 0;
    }
    if (k & 1) return 0;
    if (now !== SHIFTING) spin();                            // the latch takes what the disk brought round
    if (now === PROTECT) return disk?.writeProtected || !disk ? 0x80 : 0;
    return latch;                                            // in write mode too: the last byte written
  }

  // For the slot's boot ROM, done in JavaScript: the next nibble off the
  // disk, and how many cycles it took to come round.
  function nibble() {
    spin();
    let cells = 0;
    fresh = false;
    while (!fresh) { shift(); cells++; if (cells > 100000) return { value: 0, cycles: cells * 4 }; }
    last += cells * 4;
    return { value: latch, cycles: cells * 4 };
  }

  return {
    insert(d) { disk = d; writeLeft = 0; dirty = false; writeBlocked = false; },
    eject() { disk = null; dirty = false; writeBlocked = false; },
    get disk() { return disk; },
    io, nibble,
    // The boot ROM's start: motor on, drive 1, reading, the head back to track 0.
    recalibrate() { spin(); motor = true; drive2 = false; q6 = false; q7 = false; magnets = 0; quarter = 0; position = 0; last = cycles(); writeLeft = 0; },
    reset() { motor = false; offAt = -Infinity; magnets = 0; q6 = q7 = false; writeLeft = 0; },
    get quarter() { return quarter; },
    // Turning: the IN USE light, lit through the second after motor off too.
    get motor() { return motor || cycles() - offAt < SPIN_DOWN; },
    // Switched on ($C0E9), not just still turning.
    get motorOn() { return motor; },
    // The disk in the drive has been written to since it went in: it is no longer the one that was inserted.
    get dirty() { return dirty; },
    clearDirty() { dirty = false; },
    get writeBlocked() { return writeBlocked; },
    clearWriteBlocked() { writeBlocked = false; },
  };
}
