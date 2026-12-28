// @ts-check
/* global TextEncoder */
/**
 * Generatore QR Code ISO/IEC 18004 puro (Byte mode, Error Correction M, versioni 1–9 fino a 180 byte UTF-8).
 * Zero dipendenze esterne e 100% offline: nessun segreto 2FA o link di sblocco lascia mai il dispositivo.
 */

// [version, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCoords]
/** @type {[number, number, number, number, number, number, number[]][]} */
const VERSIONS_M = [
  [1, 10, 1, 16, 0, 0, []],
  [2, 16, 1, 28, 0, 0, [6, 18]],
  [3, 26, 1, 44, 0, 0, [6, 22]],
  [4, 18, 2, 32, 0, 0, [6, 26]],
  [5, 24, 2, 43, 0, 0, [6, 30]],
  [6, 16, 4, 27, 0, 0, [6, 34]],
  [7, 18, 4, 31, 0, 0, [6, 22, 38]],
  [8, 22, 2, 38, 2, 39, [6, 24, 42]],
  [9, 22, 3, 36, 2, 37, [6, 26, 46]],
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]);

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecCount) {
  const gen = rsGenerator(ecCount);
  const res = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ res[0];
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let i = 0; i < ecCount; i++) res[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return res;
}

/** Calcola i 15 bit di Format Info BCH(15,5) per EC Level M (indicator 0b00) e `mask` 0..7. */
export function formatBitsM(mask) {
  const data = mask & 7; // EC level M = 00 << 3 | mask
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
  }
  return ((data << 10) | rem) ^ 0x5412;
}

/** Calcola i 18 bit di Version Info BCH(18,6) per versioni >= 7. */
export function versionBits(ver) {
  let rem = ver << 12;
  for (let i = 5; i >= 0; i--) {
    if (rem & (1 << (i + 12))) rem ^= 0x1f25 << i;
  }
  return (ver << 12) | rem;
}

const MASK_FN = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function penalty(grid, size) {
  let score = 0;
  // Rule 1: 5+ consecutive same color in rows and columns
  for (let i = 0; i < size; i++) {
    let runR = 1;
    let runC = 1;
    for (let j = 1; j < size; j++) {
      if (grid[i][j] === grid[i][j - 1]) {
        if (++runR === 5) score += 3;
        else if (runR > 5) score += 1;
      } else runR = 1;
      if (grid[j][i] === grid[j - 1][i]) {
        if (++runC === 5) score += 3;
        else if (runC > 5) score += 1;
      } else runC = 1;
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
    }
  }
  // Rule 4: dark ratio balance
  let dark = 0;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (grid[r][c]) dark++;
  const pct = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

/**
 * Genera una matrice booleana NxN (`true` = modulo scuro) per il testo UTF-8 `text`.
 * @param {string} text
 * @returns {{ size: number, version: number, modules: boolean[][] }}
 */
export function encodeQr(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  const spec = VERSIONS_M.find(([, , g1b, g1d, g2b, g2d]) => bytes.length + 2 <= g1b * g1d + g2b * g2d);
  if (!spec) throw new Error('Testo troppo lungo per il QR code (massimo 180 byte)');
  const [version, ecPerBlock, g1b, g1d, g2b, g2d, align] = spec;
  const totalData = g1b * g1d + g2b * g2d;

  // Costruzione stream di bit (mode 0100 + 8-bit length + bytes + terminator + pad)
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  pushBits(0, Math.min(4, totalData * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(totalData);
  let di = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    data[di++] = byte;
  }
  const padBytes = [0xec, 0x11];
  for (let p = 0; di < totalData; p++) data[di++] = padBytes[p & 1];

  // Blocchi dati + Reed-Solomon + interleaving
  /** @type {Uint8Array[]} */
  const dataBlocks = [];
  /** @type {Uint8Array[]} */
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1b; i++) {
    const blk = data.slice(offset, offset + g1d);
    offset += g1d;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecPerBlock));
  }
  for (let i = 0; i < g2b; i++) {
    const blk = data.slice(offset, offset + g2d);
    offset += g2d;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecPerBlock));
  }
  const codewords = [];
  const maxDataLen = Math.max(g1d, g2d);
  for (let i = 0; i < maxDataLen; i++) {
    for (const b of dataBlocks) if (i < b.length) codewords.push(b[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const e of ecBlocks) codewords.push(e[i]);
  }

  // Costruzione matrice base con pattern fissi
  const size = version * 4 + 17;
  /** @type {boolean[][]} */
  const base = Array.from({ length: size }, () => Array(size).fill(false));
  /** @type {boolean[][]} */
  const fixed = Array.from({ length: size }, () => Array(size).fill(false));
  const setFixed = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r][c] = dark;
    fixed[r][c] = true;
  };

  // Finder patterns + separatori
  const placeFinder = (row, col) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        setFixed(r, c, inside && (inBorder || inCore));
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Alignment patterns (posizionati PRIMA dei timing patterns, altrimenti per versioni >= 7
  // i centri su riga/colonna 6 risultano già fixed e vengono saltati corrompendo il QR!)
  for (const r of align) {
    for (const c of align) {
      if (fixed[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFixed(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Timing patterns (solo dove non è già presente un alignment pattern)
  for (let i = 8; i < size - 8; i++) {
    if (!fixed[6][i]) setFixed(6, i, i % 2 === 0);
    if (!fixed[i][6]) setFixed(i, 6, i % 2 === 0);
  }

  // Dark module + riserva Format Info
  setFixed(size - 8, 8, true);
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      if (!fixed[8][i]) fixed[8][i] = true;
      if (!fixed[i][8]) fixed[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    fixed[8][size - 1 - i] = true;
    if (i < 7) fixed[size - 1 - i][8] = true;
  }

  // Version info (versioni >= 7)
  if (version >= 7) {
    const vbits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = Boolean((vbits >>> i) & 1);
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFixed(a, b, dark);
      setFixed(b, a, dark);
    }
  }

  // Posizionamento a zig-zag dei bit dati+EC
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (fixed[r][c]) continue;
        const dark =
          bitIdx < totalBits ? Boolean((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) : false;
        base[r][c] = dark;
        bitIdx++;
      }
    }
    upward = !upward;
  }

  const writeFormat = (grid, mask) => {
    const fmt = formatBitsM(mask);
    for (let i = 0; i <= 5; i++) grid[8][i] = Boolean((fmt >>> (14 - i)) & 1);
    grid[8][7] = Boolean((fmt >>> 8) & 1);
    grid[8][8] = Boolean((fmt >>> 7) & 1);
    grid[7][8] = Boolean((fmt >>> 6) & 1);
    for (let i = 0; i <= 5; i++) grid[5 - i][8] = Boolean((fmt >>> (5 - i)) & 1);
    for (let i = 0; i < 7; i++) grid[size - 1 - i][8] = Boolean((fmt >>> (14 - i)) & 1);
    for (let i = 0; i < 8; i++) grid[8][size - 8 + i] = Boolean((fmt >>> (7 - i)) & 1);
  };

  // Sceglie la maschera 0..7 con la penalità minore
  let bestGrid = base;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const grid = base.map((row) => [...row]);
    const fn = MASK_FN[m];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!fixed[r][c] && fn(r, c)) grid[r][c] = !grid[r][c];
      }
    }
    writeFormat(grid, m);
    const sc = penalty(grid, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestGrid = grid;
    }
  }

  return { size, version, modules: bestGrid };
}
