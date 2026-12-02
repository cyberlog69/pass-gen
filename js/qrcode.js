(function () {
  'use strict';

  // Galois Field GF(256) tables for Reed-Solomon error correction
  const EXP_TABLE = new Uint8Array(512);
  const LOG_TABLE = new Uint8Array(256);

  (function initGF256() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP_TABLE[i] = x;
      LOG_TABLE[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      EXP_TABLE[i] = EXP_TABLE[i - 255];
    }
  })();

  function gfMul(x, y) {
    if (x === 0 || y === 0) return 0;
    return EXP_TABLE[LOG_TABLE[x] + LOG_TABLE[y]];
  }

  function polyMul(p1, p2) {
    const res = new Uint8Array(p1.length + p2.length - 1);
    for (let i = 0; i < p1.length; i++) {
      for (let j = 0; j < p2.length; j++) {
        res[i + j] ^= gfMul(p1[i], p2[j]);
      }
    }
    return res;
  }

  function getGeneratorPoly(numEC) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < numEC; i++) {
      poly = polyMul(poly, new Uint8Array([1, EXP_TABLE[i]]));
    }
    return poly;
  }

  function calculateECC(dataBytes, numEC) {
    const gen = getGeneratorPoly(numEC);
    const msg = new Uint8Array(dataBytes.length + numEC);
    msg.set(dataBytes, 0);

    for (let i = 0; i < dataBytes.length; i++) {
      const coef = msg[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          msg[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return msg.slice(dataBytes.length);
  }

  // QR Code byte-mode specifications for error correction level L.
  // `blocks` contains the data-codeword count for each block. Versions 10+
  // use unequal blocks; splitting evenly would silently drop data.
  const VERSIONS = [
    { version: 1, total: 26, data: 19, ec: 7, blocks: [19] },
    { version: 2, total: 44, data: 34, ec: 10, blocks: [34] },
    { version: 3, total: 70, data: 55, ec: 15, blocks: [55] },
    { version: 4, total: 100, data: 80, ec: 20, blocks: [80] },
    { version: 5, total: 134, data: 108, ec: 26, blocks: [108] },
    { version: 6, total: 172, data: 136, ec: 18, blocks: [68, 68] },
    { version: 7, total: 196, data: 156, ec: 20, blocks: [78, 78] },
    { version: 8, total: 242, data: 194, ec: 24, blocks: [97, 97] },
    { version: 9, total: 292, data: 232, ec: 30, blocks: [116, 116] },
    { version: 10, total: 346, data: 274, ec: 18, blocks: [68, 68, 69, 69] }
  ];

  // Alignment pattern row/col coordinates per version
  const ALIGNMENT_COORDS = [
    [],               // V1: none
    [6, 18],          // V2
    [6, 22],          // V3
    [6, 26],          // V4
    [6, 30],          // V5
    [6, 34],          // V6
    [6, 22, 38],      // V7
    [6, 24, 42],      // V8
    [6, 26, 46],      // V9
    [6, 28, 50]       // V10
  ];

  const VERSION_INFO = {
    7: 0x07C94,
    8: 0x085BC,
    9: 0x09A99,
    10: 0x0A4D3
  };

  function getVersionInfo(byteLength) {
    for (const verInfo of VERSIONS) {
      // Byte mode overhead: 4 bits mode + 8-bit length (V1-V9) or
      // 16-bit length (V10+). Three bytes is conservative for V10.
      const overhead = verInfo.version < 10 ? 2 : 3;
      if (byteLength + overhead <= verInfo.data) {
        return verInfo;
      }
    }
    return null;
  }

  function encodeData(rawBytes, verInfo) {
    const { version, data: dataCapacity } = verInfo;
    const bits = [];

    function pushBits(val, length) {
      for (let i = length - 1; i >= 0; i--) {
        bits.push((val >> i) & 1);
      }
    }

    // Byte mode: 0100
    pushBits(0b0100, 4);

    // Character count indicator (8 bits for ver 1-9, 16 bits for ver 10)
    const countBits = version < 10 ? 8 : 16;
    pushBits(rawBytes.length, countBits);

    // Payload data bits
    for (let i = 0; i < rawBytes.length; i++) {
      pushBits(rawBytes[i], 8);
    }

    const totalDataBits = dataCapacity * 8;
    if (bits.length > totalDataBits) {
      throw new Error('QR payload exceeds selected version capacity');
    }

    // Terminator (up to 4 zeroes)
    const termLen = Math.min(4, totalDataBits - bits.length);
    for (let i = 0; i < termLen; i++) bits.push(0);

    // Pad to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    // Convert to bytes
    const dataBytes = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataBytes.push(b);
    }

    // Pad bytes 0xEC and 0x11 alternately
    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (dataBytes.length < dataCapacity) {
      dataBytes.push(padBytes[padIdx]);
      padIdx = 1 - padIdx;
    }

    return new Uint8Array(dataBytes);
  }

  function buildInterleavedCodewords(dataBytes, verInfo) {
    const { ec, blocks } = verInfo;
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;

    for (const blockLength of blocks) {
      const slice = dataBytes.slice(offset, offset + blockLength);
      offset += blockLength;
      dataBlocks.push(slice);
      ecBlocks.push(calculateECC(slice, ec));
    }

    const result = [];
    const maxDataLength = Math.max(...blocks);
    for (let i = 0; i < maxDataLength; i++) {
      for (const block of dataBlocks) {
        if (i < block.length) result.push(block[i]);
      }
    }
    for (let i = 0; i < ec; i++) {
      for (const block of ecBlocks) {
        result.push(block[i]);
      }
    }

    return new Uint8Array(result);
  }

  function createMatrix(version) {
    const size = version * 4 + 17;
    const matrix = [];
    const isReserved = [];
    for (let r = 0; r < size; r++) {
      matrix.push(new Uint8Array(size));
      isReserved.push(new Uint8Array(size));
    }

    function setModule(r, c, val, reserved = true) {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        matrix[r][c] = val ? 1 : 0;
        if (reserved) isReserved[r][c] = 1;
      }
    }

    // Finder pattern (7x7) + separator (8x8)
    function addFinder(row, col) {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const mr = row + r;
          const mc = col + c;
          if (mr >= 0 && mr < size && mc >= 0 && mc < size) {
            const inPattern = (r >= 0 && r <= 6 && c >= 0 && c <= 6);
            if (inPattern) {
              const isBorder = (r === 0 || r === 6 || c === 0 || c === 6);
              const isCenter = (r >= 2 && r <= 4 && c >= 2 && c <= 4);
              setModule(mr, mc, isBorder || isCenter);
            } else {
              setModule(mr, mc, 0); // separator
            }
          }
        }
      }
    }

    addFinder(0, 0);
    addFinder(0, size - 7);
    addFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!isReserved[6][i]) setModule(6, i, i % 2 === 0);
      if (!isReserved[i][6]) setModule(i, 6, i % 2 === 0);
    }

    // Alignment patterns. Centers that overlap a finder/separator are
    // skipped, but centers on a timing row/column must still be drawn.
    function isFinderArea(row, col) {
      return (row < 9 && col < 9) ||
             (row < 9 && col >= size - 8) ||
             (row >= size - 8 && col < 9);
    }

    const alignCoords = ALIGNMENT_COORDS[version - 1];
    for (let i = 0; i < alignCoords.length; i++) {
      for (let j = 0; j < alignCoords.length; j++) {
        const ar = alignCoords[i];
        const ac = alignCoords[j];
        if (isFinderArea(ar, ac)) continue;

        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) {
            const isBorder = (Math.abs(r) === 2 || Math.abs(c) === 2);
            const isCenter = (r === 0 && c === 0);
            setModule(ar + r, ac + c, isBorder || isCenter);
          }
        }
      }
    }

    // Dark module
    setModule(size - 8, 8, 1);

    // Reserve format information areas
    for (let i = 0; i < 9; i++) {
      if (!isReserved[8][i]) setModule(8, i, 0);
      if (!isReserved[i][8]) setModule(i, 8, 0);
    }
    for (let i = size - 8; i < size; i++) {
      if (!isReserved[8][i]) setModule(8, i, 0);
      if (!isReserved[i][8]) setModule(i, 8, 0);
    }

    // Version information blocks (versions 7 and above)
    if (version >= 7) {
      const versionBits = VERSION_INFO[version];
      for (let i = 0; i < 18; i++) {
        const bit = (versionBits >> i) & 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setModule(b, a, bit); // top-right block
        setModule(a, b, bit); // bottom-left block
      }
    }

    return { size, matrix, isReserved };
  }

  // Format info for Level L, mask 0: 0x77c4
  const FORMAT_INFO_L_MASK0 = 0b111011111000100;

  function applyFormatInfo(matrixObj) {
    const { size, matrix } = matrixObj;
    const format = FORMAT_INFO_L_MASK0;

    for (let i = 0; i < 15; i++) {
      const bit = (format >> i) & 1;

      // First copy: vertical strip beside the top-left finder, then the
      // horizontal strip below it. These must not be transposed.
      if (i <= 5) {
        matrix[i][8] = bit;
      } else if (i === 6) {
        matrix[7][8] = bit;
      } else if (i === 7) {
        matrix[8][8] = bit;
      } else if (i === 8) {
        matrix[8][7] = bit;
      } else {
        matrix[8][14 - i] = bit;
      }

      // Second copy: along the top-right and bottom-left edges.
      if (i < 8) {
        matrix[8][size - 1 - i] = bit;
      } else {
        matrix[size - 15 + i][8] = bit;
      }
    }
  }

  function placeData(matrixObj, codewords) {
    const { size, matrix, isReserved } = matrixObj;
    let bitIdx = 0;
    const totalBits = codewords.length * 8;

    let right = size - 1;
    let upward = true;

    while (right > 0) {
      if (right === 6) right--; // Skip vertical timing column

      const cols = [right, right - 1];
      const rows = upward
        ? Array.from({ length: size }, (_, i) => size - 1 - i)
        : Array.from({ length: size }, (_, i) => i);

      for (const r of rows) {
        for (const c of cols) {
          if (!isReserved[r][c]) {
            let bit = 0;
            if (bitIdx < totalBits) {
              const byteVal = codewords[Math.floor(bitIdx / 8)];
              bit = (byteVal >> (7 - (bitIdx % 8))) & 1;
              bitIdx++;
            }

            // Mask 0: (row + col) % 2 === 0
            if ((r + c) % 2 === 0) {
              bit ^= 1;
            }

            matrix[r][c] = bit;
          }
        }
      }

      upward = !upward;
      right -= 2;
    }
  }

  function generateQRCodeMatrix(text) {
    const encoder = new TextEncoder();
    const rawBytes = encoder.encode(text);
    const verInfo = getVersionInfo(rawBytes.length);

    if (!verInfo) {
      throw new Error('QR payload is too long');
    }

    const dataBytes = encodeData(rawBytes, verInfo);
    const codewords = buildInterleavedCodewords(dataBytes, verInfo);
    const matrixObj = createMatrix(verInfo.version);
    placeData(matrixObj, codewords);
    applyFormatInfo(matrixObj);
    return matrixObj;
  }

  function generateSVG(text, options = {}) {
    if (!text) return null;
    const matrixObj = generateQRCodeMatrix(text);
    const { size, matrix } = matrixObj;
    const margin = options.margin !== undefined ? options.margin : 2;
    const viewBoxSize = size + margin * 2;

    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${viewBoxSize} ${viewBoxSize}`);
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR Code for password');

    // Background rect
    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('width', viewBoxSize.toString());
    bg.setAttribute('height', viewBoxSize.toString());
    bg.setAttribute('fill', options.bgColor || '#ffffff');
    svg.appendChild(bg);

    // Path for dark modules
    let pathD = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (matrix[r][c] === 1) {
          const x = c + margin;
          const y = r + margin;
          pathD += `M${x},${y}h1v1h-1z `;
        }
      }
    }

    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', pathD.trim());
    path.setAttribute('fill', options.fgColor || '#0a0a0f');
    svg.appendChild(path);

    return svg;
  }

  function renderToElement(targetEl, text, options = {}) {
    while (targetEl.firstChild) {
      targetEl.removeChild(targetEl.firstChild);
    }
    const svg = generateSVG(text, options);
    if (svg) {
      targetEl.appendChild(svg);
    }
  }

  window.QRCode = Object.freeze({
    generateSVG,
    renderToElement,
    generateQRCodeMatrix
  });
})();
