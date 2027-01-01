'use strict';

// Pure JS QR Code generator (Byte mode, ECC Level L, Versions 1–5, single EC block).
// Zero dependencies — works 100% offline.

const VERSIONS = [
  null,
  { version: 1, size: 21, dataCW: 19, ecCW: 7, align: [] },
  { version: 2, size: 25, dataCW: 34, ecCW: 10, align: [6, 18] },
  { version: 3, size: 29, dataCW: 55, ecCW: 15, align: [6, 22] },
  { version: 4, size: 33, dataCW: 80, ecCW: 20, align: [6, 26] },
  { version: 5, size: 37, dataCW: 108, ecCW: 26, align: [6, 30] },
];

// Precomputed 15-bit format information strings for ECC Level L (01) and masks 0–7
// (already XORed with mask pattern 101010000010010).
const FORMAT_BITS_L = [
  0b111011111000100, // mask 0
  0b111001011110011, // mask 1
  0b111110110101010, // mask 2
  0b111100010011101, // mask 3
  0b110011000101111, // mask 4
  0b110001100011000, // mask 5
  0b110110001000001, // mask 6
  0b110100101110110, // mask 7
];

// GF(256) exp/log tables with primitive polynomial 0x11D.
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
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const buf = new Uint8Array(data.length + ecCount);
  buf.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = buf[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        buf[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return buf.slice(data.length);
}

function pickVersion(byteLength) {
  // Byte mode header for V1–9 is 4 bits mode + 8 bits length = 12 bits (1.5 bytes).
  // Max bytes that fit in dataCW: floor((dataCW * 8 - 12) / 8) = dataCW - 2.
  for (let v = 1; v < VERSIONS.length; v++) {
    if (byteLength <= VERSIONS[v].dataCW - 2) {
      return VERSIONS[v];
    }
  }
  throw new Error(`Texte trop long pour le QR code (${byteLength} octets, max 106).`);
}

function encodeCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8); // Char count (V1–9)
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const maxDataBits = spec.dataCW * 8;
  const termLen = Math.min(4, maxDataBits - bits.length);
  pushBits(0, termLen);

  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const data = new Uint8Array(spec.dataCW);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) {
      b = (b << 1) | bits[i + j];
    }
    data[byteIdx++] = b;
  }

  const pads = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < spec.dataCW) {
    data[byteIdx++] = pads[padIdx & 1];
    padIdx++;
  }

  const ec = rsEncode(data, spec.ecCW);
  const full = new Uint8Array(data.length + ec.length);
  full.set(data, 0);
  full.set(ec, data.length);
  return { data, ec, full };
}

function createBaseMatrix(spec) {
  const n = spec.size;
  const grid = Array.from({ length: n }, () => new Int8Array(n)); // 0=light, 1=dark
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

  const setModule = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  // Finder patterns + 1-module separator
  const placeFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        if (!inOuter) {
          setModule(r, c, 0);
        } else {
          const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setModule(r, c, border || center ? 1 : 0);
        }
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Alignment patterns (skip if overlapping finder patterns)
  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if (isFunc[ar][ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setModule(ar + dr, ac + dc, dist === 0 || dist === 2 ? 1 : 0);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    const dark = i % 2 === 0 ? 1 : 0;
    if (!isFunc[6][i]) setModule(6, i, dark);
    if (!isFunc[i][6]) setModule(i, 6, dark);
  }

  // Dark module
  setModule(4 * spec.version + 9, 8, 1);

  // Reserve format info modules
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = n - 8; i < n; i++) {
    isFunc[8][i] = 1;
  }
  for (let i = n - 7; i < n; i++) {
    isFunc[i][8] = 1;
  }

  return { grid, isFunc };
}

function placeDataBits(grid, isFunc, codewords) {
  const n = grid.length;
  const totalBits = codewords.length * 8;
  let bitIdx = 0;
  let upward = true;

  for (let col = n - 1; col >= 1; col -= 2) {
    if (col === 6) col--; // Skip vertical timing pattern
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (isFunc[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        grid[r][c] = bit;
      }
    }
    upward = !upward;
  }
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function writeFormatInfo(grid, mask) {
  const n = grid.length;
  const bits = FORMAT_BITS_L[mask];

  // Around top-left finder
  const tlCoords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (let i = 0; i < 15; i++) {
    const bit = (bits >> (14 - i)) & 1;
    const [r, c] = tlCoords[i];
    grid[r][c] = bit;
  }

  // Bottom-left vertical (bits 14..8) and top-right horizontal (bits 7..0)
  for (let i = 0; i < 7; i++) {
    const bit = (bits >> (14 - i)) & 1;
    grid[n - 1 - i][8] = bit;
  }
  for (let i = 0; i < 8; i++) {
    const bit = (bits >> (7 - i)) & 1;
    grid[8][n - 8 + i] = bit;
  }
}

function computePenalty(grid) {
  const n = grid.length;
  let penalty = 0;

  // Rule 1: runs of 5+ same-color modules in rows & cols
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (grid[r][c] === grid[r][c - 1]) {
        run++;
      } else {
        if (run >= 5) penalty += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) penalty += 3 + (run - 5);
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (grid[r][c] === grid[r - 1][c]) {
        run++;
      } else {
        if (run >= 5) penalty += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) penalty += 3 + (run - 5);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 3: finder-like patterns
  const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const matchAt = (line, start, pat) => {
    for (let k = 0; k < 11; k++) {
      if (line[start + k] !== pat[k]) return false;
    }
    return true;
  };
  for (let r = 0; r < n; r++) {
    for (let c = 0; c <= n - 11; c++) {
      if (matchAt(grid[r], c, p1) || matchAt(grid[r], c, p2)) penalty += 40;
    }
  }
  const colBuf = new Int8Array(n);
  for (let c = 0; c < n; c++) {
    for (let r = 0; r < n; r++) colBuf[r] = grid[r][c];
    for (let r = 0; r <= n - 11; r++) {
      if (matchAt(colBuf, r, p1) || matchAt(colBuf, r, p2)) penalty += 40;
    }
  }

  // Rule 4: dark module balance
  let dark = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) dark += grid[r][c];
  }
  const pct = (dark * 100) / (n * n);
  const prev5 = Math.floor(pct / 5) * 5;
  const next5 = prev5 + 5;
  penalty += Math.min(Math.abs(prev5 - 50), Math.abs(next5 - 50)) * 2;

  return penalty;
}

function encodeMatrix(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  const spec = pickVersion(bytes.length);
  const { full } = encodeCodewords(bytes, spec);
  const { grid: baseGrid, isFunc } = createBaseMatrix(spec);
  placeDataBits(baseGrid, isFunc, full);

  let bestMask = 0;
  let bestScore = Infinity;
  let bestGrid = null;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseGrid.map((row) => new Int8Array(row));
    for (let r = 0; r < spec.size; r++) {
      for (let c = 0; c < spec.size; c++) {
        if (!isFunc[r][c] && maskBit(mask, r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    writeFormatInfo(candidate, mask);
    const score = computePenalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestGrid = candidate;
    }
  }

  return {
    version: spec.version,
    size: spec.size,
    mask: bestMask,
    modules: bestGrid.map((row) => Array.from(row, (v) => v === 1)),
  };
}

function toSvg(text, options = {}) {
  const margin = Number.isInteger(options.margin) && options.margin >= 0 ? options.margin : 4;
  const fg = options.color || '#18181B';
  const bg = options.background || '#FFFFFF';
  const { size, modules } = encodeMatrix(text);
  const viewSize = size + margin * 2;

  const parts = [];
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (modules[r][c]) {
        const start = c;
        while (c < size && modules[r][c]) c++;
        parts.push(`M${start + margin},${r + margin}h${c - start}v1h-${c - start}z`);
      } else {
        c++;
      }
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" ` +
    `shape-rendering="crispEdges" role="img" aria-label="QR Code pour rejoindre la partie">` +
    `<rect width="${viewSize}" height="${viewSize}" fill="${bg}"/>` +
    `<path d="${parts.join('')}" fill="${fg}"/>` +
    `</svg>`
  );
}

module.exports = {
  encodeMatrix,
  toSvg,
  rsEncode,
  encodeCodewords,
  pickVersion,
  VERSIONS,
  FORMAT_BITS_L,
  gfMul,
  GF_EXP,
  GF_LOG,
};
