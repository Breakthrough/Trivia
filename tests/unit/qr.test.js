// Tests of the QR code generator of the host screen.
import { assert, assertEqual, assertThrows, test } from "../harness.js";
import { drawQr, makeQrCode, qrPath } from "../../site/js/host/qr.js";

test("the lobby redraws its code after an invalid link or a restored canvas", () => {
  const canvas = document.createElement("canvas");
  drawQr(canvas, "");
  assert(canvas.hidden);
  drawQr(canvas, "x".repeat(300));
  assert(canvas.hidden);
  drawQr(canvas, "https://example.org/?room=BKTR");
  assert(!canvas.hidden);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  canvas.dispatchEvent(new Event("contextrestored"));
  const unit = canvas.width / (makeQrCode("https://example.org/?room=BKTR").size + 8);
  assertEqual(ctx.getImageData(0, 0, 1, 1).data[0], 255);
  assertEqual(ctx.getImageData(4 * unit, 4 * unit, 1, 1).data[0], 0);
});

// The expected codes come from a different program: the package qrcode-generator 2.0.4 by
// Kazuhiko Arase, with the level M and the byte mode. Each row is a hex number. The first module
// of the row is the highest bit. "mask" is the mask pattern that the package selected.
const VECTORS = [
  {
    text: "HELLO WORLD",
    mask: 3,
    hex: [
      "1fd17f", "105141", "17405d", "17555d", "174e5d", "104741", "1fd57f", "001f00", "16eb4b", "0c2fec", "00faa3",
      "15b22a", "116d85", "001665", "1fd7f0", "105caf", "174948", "175c4e", "175924", "104ef1", "1fdaa0",
    ],
  },
  {
    text: "https://breakthrough.github.io/Trivia/?room=BKTR",
    mask: 3,
    hex: [
      "1fd09fe7f", "105f95b41", "17481965d", "175153f5d", "1743c935d", "10454f141", "1fd55557f", "001c0d300",
      "16e61ea4b", "111d1626d", "115a49bbb", "1183e606b", "0cff06c98", "1d3314c8e", "06fdf0568", "023d938dc",
      "1b6ca7cd4", "03a7bd3d9", "116729c36", "0da162311", "1e42c700c", "1210e4e6d", "02c91cb6f", "0a30127da",
      "1762687f0", "001b3a31b", "1fd003f50", "1057b1b1f", "174ac93f6", "175a0fd25", "1752465ec", "10447a7b1",
      "1fd36da54",
    ],
  },
  {
    // This text needs the version 7, which has version bits and six alignment patterns.
    text: "https://example.org/path/abcdefghijklmnopqrstuvwxyz0123456789-._~https://example.org/path/abcdefghijklmnopq",
    mask: 0,
    hex: [
      "1fcd594cd97f", "1054556dd241", "174a4b5ae25d", "1744037c835d", "175233fbdf5d", "104d9b1b6841", "1fd55555557f",
      "0001a117b300", "154797f9fe12", "0a2a62a12291", "04f22d6b0a9b", "0f15593c96f2", "0be64c21f8b0", "1aa8cd989017",
      "1a5f90f95833", "0405aa973d11", "06ec15e9f07d", "1b37c750a823", "09c1269b1285", "18bee23915f0", "0bffddfff5f2",
      "15105d1a1113", "095c1b5ca357", "0114ef1b5f13", "0dfe89f7f5fb", "1c1719e3008f", "06f985c1b2c7", "0918548a59f1",
      "055930563520", "15b1c64b72c7", "1362187a595b", "0db4822b55e3", "086aa1f33889", "12a251620b83", "015f158223cd",
      "0f0373e534c0", "13660df33df0", "0011d5153113", "1fcb1f57a357", "104afb19b910", "175689ff7ffb", "17459c51133f",
      "175d3f7a237f", "104503989832", "1fd02fddfca3",
    ],
  },
];

/** Turns the hex rows of a vector into rows of "1" and "0". */
function toRows(hex) {
  const size = hex.length;
  return hex.map((row) => BigInt("0x" + row).toString(2).padStart(size, "0"));
}

for (const vector of VECTORS) {
  test("a code of " + vector.hex.length + " modules is equal to the code of the reference program", () => {
    const code = makeQrCode(vector.text, vector.mask);
    assertEqual(code.size, vector.hex.length);
    assertEqual(code.mask, vector.mask);
    assertEqual(code.rows, toRows(vector.hex));
  });
}

test("the size grows with the length of the text", () => {
  assertEqual(makeQrCode("A").version, 1);
  assertEqual(makeQrCode("A").size, 21);
  assertEqual(makeQrCode("x".repeat(14)).version, 1);
  assertEqual(makeQrCode("x".repeat(15)).version, 2);
  assertEqual(makeQrCode("x".repeat(62)).version, 4);
  assertEqual(makeQrCode("x".repeat(180)).version, 9);
  assertEqual(makeQrCode("x".repeat(213)).version, 10);
  assertEqual(makeQrCode("x".repeat(213)).size, 57);
});

test("a text that is too long gives an error", () => {
  assertThrows(() => makeQrCode("x".repeat(214)));
});

test("the generator selects one of the 8 masks, and that code is equal to the code with the forced mask", () => {
  const text = "https://breakthrough.github.io/Trivia/?room=BKTR";
  const code = makeQrCode(text);
  assert(code.mask >= 0 && code.mask <= 7);
  assertEqual(code.rows, makeQrCode(text, code.mask).rows);
});

test("each code has the three finder patterns", () => {
  const code = makeQrCode("https://example.org/?room=BKTR");
  const last = code.size - 7;
  const finder = ["1111111", "1000001", "1011101", "1011101", "1011101", "1000001", "1111111"];
  for (const [top, left] of [[0, 0], [0, last], [last, 0]]) {
    assertEqual(finder.map((unused, row) => code.rows[top + row].slice(left, left + 7)), finder);
  }
});

test("a text with a character that is not ASCII uses the bytes of UTF-8", () => {
  // 13 characters of one byte and one character of two bytes need 15 bytes, which is the version 2.
  assertEqual(makeQrCode("x".repeat(13) + "\u00e9").version, 2);
});

test("the path of the picture covers each dark module one time", () => {
  const code = makeQrCode("HELLO WORLD");
  const { path, size } = qrPath(code);
  assertEqual(size, code.size + 8);
  let covered = 0;
  for (const match of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)) {
    const [x, y, length] = [Number(match[1]) - 4, Number(match[2]) - 4, Number(match[3])];
    assertEqual(match[3], match[4]);
    assertEqual(code.rows[y].slice(x, x + length), "1".repeat(length));
    covered += length;
  }
  assertEqual(covered, code.rows.join("").split("1").length - 1);
});
