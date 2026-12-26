// A small QR code generator for the join link on the host screen.
//
// It makes a QR code of model 2 in byte mode with the error correction level M. It can make the
// versions 1 to 10, which hold up to 213 bytes. A join link has about 50 bytes.
// The steps follow the standard ISO/IEC 18004: the data bits, the Reed-Solomon codewords, the
// fixed patterns, the data modules, the best of the 8 masks, the format bits and the version bits.

/**
 * @typedef {Object} QrCode
 * @property {number} version  The version, 1 to 10.
 * @property {number} size     The number of modules in each row and each column.
 * @property {number} mask     The mask pattern, 0 to 7.
 * @property {string[]} rows   One text for each row. "1" is a dark module and "0" is a light module.
 */

/** The largest version that this file can make. */
const MAX_VERSION = 10;

/**
 * The blocks of each version for the level M: the number of error correction codewords in each
 * block, then pairs of (number of blocks, data codewords in each block).
 * @type {number[][]}
 */
const BLOCKS = [
  [],
  [10, 1, 16],
  [16, 1, 28],
  [26, 1, 44],
  [18, 2, 32],
  [24, 2, 43],
  [16, 4, 27],
  [18, 4, 31],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
];

/** The positions of the centres of the alignment patterns of each version. */
const ALIGNMENT = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// The tables of the field GF(256) with the polynomial x^8 + x^4 + x^3 + x^2 + 1.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let power = 0, value = 1; power < 255; power++) {
  EXP[power] = value;
  EXP[power + 255] = value;
  LOG[value] = power;
  value <<= 1;
  if (value & 0x100) value ^= 0x11d;
}

/**
 * @param {number} a
 * @param {number} b
 * @returns {number} The product of two values of the field.
 */
function multiply(a, b) {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

/**
 * Gives the error correction codewords of one block.
 * @param {number[]} data  The data codewords of the block.
 * @param {number} count   The number of error correction codewords.
 * @returns {number[]}
 */
function errorCodewords(data, count) {
  // The generator polynomial is the product of (x - 2^i) for i from 0 to count - 1.
  let generator = [1];
  for (let i = 0; i < count; i++) {
    const next = new Array(generator.length + 1).fill(0);
    for (let j = 0; j < generator.length; j++) {
      next[j] ^= generator[j];
      next[j + 1] ^= multiply(generator[j], EXP[i]);
    }
    generator = next;
  }
  // The codewords are the remainder of the division of the data by the generator.
  const remainder = new Array(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ /** @type {number} */ (remainder.shift());
    remainder.push(0);
    for (let j = 0; j < count; j++) remainder[j] ^= multiply(generator[j + 1], factor);
  }
  return remainder;
}

/**
 * @param {number} version
 * @returns {number} The number of data codewords of the version.
 */
function dataCapacity(version) {
  const row = BLOCKS[version];
  let total = 0;
  for (let i = 1; i < row.length; i += 2) total += row[i] * row[i + 1];
  return total;
}

/**
 * Makes all codewords of the symbol: the data with its header and padding, split into blocks,
 * with the error correction codewords, in the sequence of the standard.
 * @param {Uint8Array} bytes  The bytes of the text.
 * @param {number} version
 * @returns {number[]}
 */
function makeCodewords(bytes, version) {
  /** @type {number[]} */
  const bits = [];
  /** @param {number} value @param {number} length */
  const put = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(0b0100, 4); // Byte mode.
  put(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) put(byte, 8);
  const capacity = dataCapacity(version) * 8;
  put(0, Math.min(4, capacity - bits.length)); // The terminator.
  while (bits.length % 8 !== 0) bits.push(0);
  /** @type {number[]} */
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(Number.parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < capacity / 8; pad ^= 0xec ^ 0x11) data.push(pad);

  const row = BLOCKS[version];
  /** @type {number[][]} */
  const dataBlocks = [];
  /** @type {number[][]} */
  const errorBlocks = [];
  let offset = 0;
  for (let i = 1; i < row.length; i += 2) {
    for (let n = 0; n < row[i]; n++) {
      const block = data.slice(offset, offset + row[i + 1]);
      offset += row[i + 1];
      dataBlocks.push(block);
      errorBlocks.push(errorCodewords(block, row[0]));
    }
  }
  // The symbol takes one codeword of each block in turn. The last blocks can be one codeword longer.
  /** @type {number[]} */
  const result = [];
  for (const blocks of [dataBlocks, errorBlocks]) {
    const longest = Math.max(...blocks.map((block) => block.length));
    for (let i = 0; i < longest; i++) {
      for (const block of blocks) {
        if (i < block.length) result.push(block[i]);
      }
    }
  }
  return result;
}

/**
 * Makes the grid with the fixed patterns of the version. A cell is 1 (dark), 0 (light) or -1 (free
 * for data). The cells of the format bits and the version bits are 0 until setFormat() fills them.
 * @param {number} version
 * @returns {number[][]}
 */
function makeGrid(version) {
  const size = 17 + 4 * version;
  /** @type {number[][]} */
  const grid = Array.from({ length: size }, () => new Array(size).fill(-1));
  /** @param {number} row @param {number} col @param {number} value */
  const set = (row, col, value) => {
    if (row >= 0 && row < size && col >= 0 && col < size) grid[row][col] = value;
  };
  // The three finder patterns with their light borders.
  for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(top + r, left + c, ring === 2 || ring === 4 ? 0 : 1);
      }
    }
  }
  // The alignment patterns. A pattern that would touch a finder pattern is left out.
  const centres = ALIGNMENT[version];
  for (const row of centres) {
    for (const col of centres) {
      if (grid[row][col] !== -1) continue;
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) set(row + r, col + c, Math.max(Math.abs(r), Math.abs(c)) === 1 ? 0 : 1);
      }
    }
  }
  // The timing patterns.
  for (let i = 8; i < size - 8; i++) {
    if (grid[6][i] === -1) grid[6][i] = i % 2 === 0 ? 1 : 0;
    if (grid[i][6] === -1) grid[i][6] = i % 2 === 0 ? 1 : 0;
  }
  // The cells of the format bits, and the module that is always dark.
  for (let i = 0; i < 9; i++) {
    if (grid[8][i] === -1) grid[8][i] = 0;
    if (grid[i][8] === -1) grid[i][8] = 0;
  }
  for (let i = 0; i < 8; i++) {
    grid[8][size - 1 - i] = 0;
    grid[size - 1 - i][8] = 0;
  }
  grid[size - 8][8] = 1;
  // The cells of the version bits.
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      grid[size - 11 + (i % 3)][Math.floor(i / 3)] = 0;
      grid[Math.floor(i / 3)][size - 11 + (i % 3)] = 0;
    }
  }
  return grid;
}

/**
 * Tells if the mask pattern changes the module at this position.
 * @param {number} mask
 * @param {number} row
 * @param {number} col
 * @returns {boolean}
 */
function isMasked(mask, row, col) {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

/**
 * Writes the format bits and the version bits into the grid.
 * @param {number[][]} grid
 * @param {number} version
 * @param {number} mask
 */
function setFormat(grid, version, mask) {
  const size = grid.length;
  // The two bits of the level M are 00, so the data of the format bits is the mask number.
  let rest = mask;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
  const format = ((mask << 10) | rest) ^ 0x5412;
  /** @param {number} i */
  const bit = (i) => (format >>> i) & 1;
  for (let i = 0; i <= 5; i++) grid[i][8] = bit(i);
  grid[7][8] = bit(6);
  grid[8][8] = bit(7);
  grid[8][7] = bit(8);
  for (let i = 9; i < 15; i++) grid[8][14 - i] = bit(i);
  for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = bit(i);
  for (let i = 8; i < 15; i++) grid[size - 15 + i][8] = bit(i);
  grid[size - 8][8] = 1;

  if (version < 7) return;
  rest = version;
  for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
  const info = (version << 12) | rest;
  for (let i = 0; i < 18; i++) {
    const value = (info >>> i) & 1;
    grid[Math.floor(i / 3)][size - 11 + (i % 3)] = value;
    grid[size - 11 + (i % 3)][Math.floor(i / 3)] = value;
  }
}

/**
 * Gives the penalty points of a finished grid. The mask with the fewest points is the best one.
 * @param {number[][]} grid
 * @returns {number}
 */
function penalty(grid) {
  const size = grid.length;
  let points = 0;
  let dark = 0;
  for (let swap = 0; swap < 2; swap++) {
    for (let a = 0; a < size; a++) {
      let run = 0;
      let last = -1;
      let recent = 0;
      for (let b = 0; b < size; b++) {
        const value = swap ? grid[b][a] : grid[a][b];
        // Rule 1: five or more modules of one colour in a line.
        if (value === last) {
          run++;
          if (run === 5) points += 3;
          else if (run > 5) points++;
        } else {
          run = 1;
          last = value;
        }
        // Rule 3: the pattern of a finder (1011101) with four light modules on one side.
        recent = ((recent << 1) | value) & 0x7ff;
        if (b >= 10 && (recent === 0b10111010000 || recent === 0b00001011101)) points += 40;
      }
    }
  }
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const value = grid[row][col];
      dark += value;
      // Rule 2: a block of 2 x 2 modules of one colour.
      if (row + 1 < size && col + 1 < size && value === grid[row][col + 1] && value === grid[row + 1][col] && value === grid[row + 1][col + 1]) {
        points += 3;
      }
    }
  }
  // Rule 4: the part of dark modules is far from one half.
  points += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
  return points;
}

/**
 * Makes a QR code for a text.
 * @param {string} text         The text, for example the join link.
 * @param {number} [forceMask]  Use this mask pattern (0 to 7). Without it, the function selects the
 *                              best mask. The tests use it.
 * @returns {QrCode}
 */
export function makeQrCode(text, forceMask) {
  const bytes = new TextEncoder().encode(String(text));
  let version = 1;
  while (version <= MAX_VERSION && bytes.length > dataCapacity(version) - (version < 10 ? 2 : 3)) version++;
  if (version > MAX_VERSION) throw new RangeError("The text is too long for the QR code.");

  const codewords = makeCodewords(bytes, version);
  const base = makeGrid(version);
  const size = base.length;
  // The data modules go in columns of two modules, from the bottom right corner, up and down in turn.
  /** @type {[number, number][]} */
  const cells = [];
  for (let right = size - 1, up = true; right >= 1; right -= 2, up = !up) {
    if (right === 6) right = 5; // The column of the timing pattern holds no data.
    for (let step = 0; step < size; step++) {
      const row = up ? size - 1 - step : step;
      for (const col of [right, right - 1]) {
        if (base[row][col] === -1) cells.push([row, col]);
      }
    }
  }

  /** @type {{ grid: number[][], mask: number, points: number } | null} */
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    if (forceMask !== undefined && mask !== forceMask) continue;
    const grid = base.map((row) => row.slice());
    cells.forEach(([row, col], index) => {
      // The modules that are left after the last codeword are light before the mask.
      const byte = codewords[index >>> 3];
      const value = byte === undefined ? 0 : (byte >>> (7 - (index & 7))) & 1;
      grid[row][col] = isMasked(mask, row, col) ? value ^ 1 : value;
    });
    setFormat(grid, version, mask);
    const points = penalty(grid);
    if (!best || points < best.points) best = { grid, mask, points };
  }
  if (!best) throw new RangeError("The mask pattern must be a number from 0 to 7.");
  return { version, size, mask: best.mask, rows: best.grid.map((row) => row.join("")) };
}

/**
 * Makes the path data of the dark modules for an SVG picture. One unit is one module.
 * @param {QrCode} code
 * @param {number} [margin] The light border around the code, in modules. The standard asks for 4.
 * @returns {{ path: string, size: number }} The path and the size of the picture with its border.
 */
export function qrPath(code, margin = 4) {
  const parts = [];
  code.rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== "1") continue;
      let end = x;
      while (end + 1 < row.length && row[end + 1] === "1") end++;
      parts.push("M" + (x + margin) + " " + (y + margin) + "h" + (end - x + 1) + "v1h-" + (end - x + 1) + "z");
      x = end;
    }
  });
  return { path: parts.join(""), size: code.size + 2 * margin };
}

// Paint solid squares directly. The picture does not depend on SVG styling
// or browser theme colors, and the white border is part of the bitmap.
export function drawQr(canvas, link) {
  canvas.oncontextrestored = null;
  if (typeof link !== "string" || !link.trim()) {
    canvas.hidden = true;
    return;
  }
  try {
    const { size, rows } = makeQrCode(link);
    // Browsers can release a canvas when a tab or display goes to sleep.
    canvas.oncontextrestored = () => drawQr(canvas, link);
    const unit = 16;
    const margin = 4;
    canvas.width = canvas.height = unit * (size + 2 * margin);
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#000";
    rows.forEach((row, y) => {
      for (let x = 0; x < size; x++) {
        if (row[x] === "1") ctx.fillRect((x + margin) * unit, (y + margin) * unit, unit, unit);
      }
    });
    canvas.hidden = false;
  } catch {
    canvas.hidden = true;
  }
}
