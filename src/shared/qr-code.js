const TOTAL_CODEWORDS = [
  -1, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655, 733, 815, 901, 991,
  1085, 1156, 1258, 1364, 1474, 1588, 1706, 1828, 1921, 2051, 2185, 2323, 2465, 2611, 2761, 2876,
  3034, 3196, 3362, 3532, 3706
];

const ECC_CODEWORDS_PER_BLOCK_LOW = [
  -1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28,
  28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30
];

const ECC_BLOCKS_LOW = [
  -1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7,
  8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25
];

const PAD_CODEWORDS = [0xec, 0x11];
const GF_EXP = [];
const GF_LOG = Array(256).fill(0);

let gfValue = 1;
for (let i = 0; i < 255; i += 1) {
  GF_EXP[i] = gfValue;
  GF_LOG[gfValue] = i;
  gfValue <<= 1;
  if (gfValue & 0x100) gfValue ^= 0x11d;
}

export function createQrCodeSvg(text, options = {}) {
  const qr = encodeQrCode(text);
  const border = Number.isFinite(options.border) ? Math.max(0, Math.floor(options.border)) : 4;
  const size = qr.size + border * 2;
  const cells = [];

  for (let y = 0; y < qr.size; y += 1) {
    for (let x = 0; x < qr.size; x += 1) {
      if (qr.modules[y][x]) cells.push(`M${x + border} ${y + border}h1v1h-1z`);
    }
  }

  return [
    `<svg class="transfer-qr-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="Transfer QR code" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges">`,
    `<rect width="${size}" height="${size}" fill="#fff"/>`,
    `<path d="${cells.join(" ")}" fill="#06140d"/>`,
    `</svg>`
  ].join("");
}

function encodeQrCode(text) {
  const bytes = [...new TextEncoder().encode(String(text || ""))];
  const version = chooseVersion(bytes.length);
  const dataCodewords = getDataCodewordCount(version);
  const data = createDataCodewords(bytes, version, dataCodewords);
  const codewords = addErrorCorrectionAndInterleave(data, version);
  let best = null;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = drawQrCode(version, codewords, mask);
    const penalty = getPenaltyScore(candidate.modules);
    if (!best || penalty < best.penalty) best = { ...candidate, penalty };
  }

  return best;
}

function chooseVersion(byteLength) {
  for (let version = 1; version <= 40; version += 1) {
    const countBits = version < 10 ? 8 : 16;
    if (byteLength >= (1 << countBits)) continue;
    if (4 + countBits + byteLength * 8 <= getDataCodewordCount(version) * 8) return version;
  }
  throw new Error("Transfer URI is too long to encode.");
}

function createDataCodewords(bytes, version, dataCodewords) {
  const bits = [];
  appendBits(bits, 0x4, 4);
  appendBits(bits, bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) appendBits(bits, byte, 8);

  const capacityBits = dataCodewords * 8;
  appendBits(bits, 0, Math.min(4, capacityBits - bits.length));
  while (bits.length % 8) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    data.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
  }
  for (let i = 0; data.length < dataCodewords; i += 1) data.push(PAD_CODEWORDS[i % 2]);
  return data;
}

function appendBits(bits, value, length) {
  for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
}

function addErrorCorrectionAndInterleave(data, version) {
  const totalCodewords = TOTAL_CODEWORDS[version];
  const ecCodewords = ECC_CODEWORDS_PER_BLOCK_LOW[version];
  const blockCount = ECC_BLOCKS_LOW[version];
  const shortBlockCount = blockCount - (totalCodewords % blockCount);
  const shortBlockLength = Math.floor(totalCodewords / blockCount);
  const shortDataLength = shortBlockLength - ecCodewords;
  const divisor = reedSolomonDivisor(ecCodewords);
  const blocks = [];
  let offset = 0;

  for (let i = 0; i < blockCount; i += 1) {
    const dataLength = shortDataLength + (i < shortBlockCount ? 0 : 1);
    const blockData = data.slice(offset, offset + dataLength);
    offset += dataLength;
    blocks.push({
      data: blockData,
      ecc: reedSolomonRemainder(blockData, divisor)
    });
  }

  const result = [];
  const maxDataLength = Math.max(...blocks.map((block) => block.data.length));
  for (let i = 0; i < maxDataLength; i += 1) {
    for (const block of blocks) {
      if (i < block.data.length) result.push(block.data[i]);
    }
  }
  for (let i = 0; i < ecCodewords; i += 1) {
    for (const block of blocks) result.push(block.ecc[i]);
  }
  return result;
}

function reedSolomonDivisor(degree) {
  const result = Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < result.length; j += 1) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 2);
  }
  return result;
}

function reedSolomonRemainder(data, divisor) {
  const result = Array(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    for (let i = 0; i < divisor.length; i += 1) result[i] ^= gfMultiply(divisor[i], factor);
  }
  return result;
}

function gfMultiply(left, right) {
  if (!left || !right) return 0;
  return GF_EXP[(GF_LOG[left] + GF_LOG[right]) % 255];
}

function drawQrCode(version, codewords, mask) {
  const size = version * 4 + 17;
  const modules = createMatrix(size, false);
  const isFunction = createMatrix(size, false);
  const setFunction = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = Boolean(dark);
    isFunction[y][x] = true;
  };

  drawFunctionPatterns(version, size, modules, isFunction, setFunction);
  drawFormatBits(size, mask, setFunction);
  if (version >= 7) drawVersionBits(version, size, setFunction);
  drawDataCodewords(size, modules, isFunction, codewords, mask);
  drawFormatBits(size, mask, setFunction);
  return { modules, size };
}

function createMatrix(size, value) {
  return Array.from({ length: size }, () => Array(size).fill(value));
}

function drawFunctionPatterns(version, size, modules, isFunction, setFunction) {
  drawFinderPattern(3, 3, setFunction);
  drawFinderPattern(size - 4, 3, setFunction);
  drawFinderPattern(3, size - 4, setFunction);

  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    setFunction(6, i, dark);
    setFunction(i, 6, dark);
  }

  const align = alignmentPatternPositions(version, size);
  for (const y of align) {
    for (const x of align) {
      if (!isFunction[y][x]) drawAlignmentPattern(x, y, setFunction);
    }
  }

  setFunction(8, size - 8, true);
}

function drawFinderPattern(cx, cy, setFunction) {
  for (let dy = -4; dy <= 4; dy += 1) {
    for (let dx = -4; dx <= 4; dx += 1) {
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      setFunction(cx + dx, cy + dy, distance === 0 || distance === 1 || distance === 3);
    }
  }
}

function drawAlignmentPattern(cx, cy, setFunction) {
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      setFunction(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
}

function alignmentPatternPositions(version, size) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + count * 2 + 1) / (count * 2 - 2)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < count; pos -= step) result.splice(1, 0, pos);
  return result;
}

function drawFormatBits(size, mask, setFunction) {
  const bits = getFormatBits(mask);
  for (let i = 0; i <= 5; i += 1) setFunction(8, i, getBit(bits, i));
  setFunction(8, 7, getBit(bits, 6));
  setFunction(8, 8, getBit(bits, 7));
  setFunction(7, 8, getBit(bits, 8));
  for (let i = 9; i < 15; i += 1) setFunction(14 - i, 8, getBit(bits, i));

  for (let i = 0; i < 8; i += 1) setFunction(size - 1 - i, 8, getBit(bits, i));
  for (let i = 8; i < 15; i += 1) setFunction(8, size - 15 + i, getBit(bits, i));
  setFunction(8, size - 8, true);
}

function getFormatBits(mask) {
  const data = (1 << 3) | mask;
  let remainder = data;
  for (let i = 0; i < 10; i += 1) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  return ((data << 10) | remainder) ^ 0x5412;
}

function drawVersionBits(version, size, setFunction) {
  let remainder = version;
  for (let i = 0; i < 12; i += 1) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  const bits = (version << 12) | remainder;
  for (let i = 0; i < 18; i += 1) {
    const bit = getBit(bits, i);
    const x = size - 11 + (i % 3);
    const y = Math.floor(i / 3);
    setFunction(x, y, bit);
    setFunction(y, x, bit);
  }
}

function drawDataCodewords(size, modules, isFunction, codewords, mask) {
  const bits = [];
  for (const codeword of codewords) appendBits(bits, codeword, 8);

  let bitIndex = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right -= 1;
    for (let vert = 0; vert < size; vert += 1) {
      const y = upward ? size - 1 - vert : vert;
      for (let dx = 0; dx < 2; dx += 1) {
        const x = right - dx;
        if (isFunction[y][x]) continue;
        let dark = bitIndex < bits.length && bits[bitIndex] === 1;
        if (maskApplies(mask, x, y)) dark = !dark;
        modules[y][x] = dark;
        bitIndex += 1;
      }
    }
    upward = !upward;
  }
}

function maskApplies(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return false;
  }
}

function getPenaltyScore(modules) {
  const size = modules.length;
  let penalty = 0;

  for (let y = 0; y < size; y += 1) penalty += runPenalty(modules[y]);
  for (let x = 0; x < size; x += 1) penalty += runPenalty(modules.map((row) => row[x]));

  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const color = modules[y][x];
      if (modules[y][x + 1] === color && modules[y + 1][x] === color && modules[y + 1][x + 1] === color) penalty += 3;
    }
  }

  for (let y = 0; y < size; y += 1) penalty += finderPenalty(modules[y]);
  for (let x = 0; x < size; x += 1) penalty += finderPenalty(modules.map((row) => row[x]));

  const dark = modules.flat().filter(Boolean).length;
  penalty += Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
  return penalty;
}

function runPenalty(line) {
  let penalty = 0;
  let runColor = line[0];
  let runLength = 1;
  for (let i = 1; i < line.length; i += 1) {
    if (line[i] === runColor) {
      runLength += 1;
    } else {
      if (runLength >= 5) penalty += runLength - 2;
      runColor = line[i];
      runLength = 1;
    }
  }
  return penalty + (runLength >= 5 ? runLength - 2 : 0);
}

function finderPenalty(line) {
  let penalty = 0;
  for (let i = 0; i <= line.length - 7; i += 1) {
    if (!line[i] || line[i + 1] || !line[i + 2] || !line[i + 3] || !line[i + 4] || line[i + 5] || !line[i + 6]) continue;
    const before = i >= 4 && !line[i - 1] && !line[i - 2] && !line[i - 3] && !line[i - 4];
    const after = i + 11 <= line.length && !line[i + 7] && !line[i + 8] && !line[i + 9] && !line[i + 10];
    if (before || after) penalty += 40;
  }
  return penalty;
}

function getDataCodewordCount(version) {
  return TOTAL_CODEWORDS[version] - ECC_CODEWORDS_PER_BLOCK_LOW[version] * ECC_BLOCKS_LOW[version];
}

function getBit(value, index) {
  return ((value >>> index) & 1) !== 0;
}
