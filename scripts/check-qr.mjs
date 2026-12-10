#!/usr/bin/env node
/**
 * Checks js/utils/qr.js against a real QR reader: macOS's Core Image
 * detector (CIDetector) decodes codes of every size FIE can draw, and each
 * must read back exactly. macOS only (needs `swift`).
 *
 *   node scripts/check-qr.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { qrMatrix } from '../js/utils/qr.js';

const samples = [
  'A',
  'https://propertymanagementos-alpha.vercel.app/',
  'https://propertymanagementos-alpha.vercel.app/#join=9d864787-6b81-47aa-b085-9ef4b9021e8a.20000000-0000-4000-8000-000000000003.ABCD-EFGH',
  'Kwahu Lettings · Yaw B. · ₵ 1,200',
];
// Lengths that land on every version 1–20.
for (let n = 10; n <= 666; n += 16) samples.push(Array.from({ length: n }, (_, i) => 'abcdefghijklmnopqrstuvwxyz0123456789-./#='[i % 41]).join(''));

const dir = mkdtempSync(join(tmpdir(), 'fie-qr-'));
const files = samples.map((text, i) => {
  const m = qrMatrix(text);
  const file = join(dir, `${i}.txt`);
  writeFileSync(file, m.map((row) => row.map((d) => (d ? '1' : '0')).join('')).join('\n'));
  return { file, text, size: m.length };
});

const swift = `
import Foundation
import CoreImage
for path in CommandLine.arguments.dropFirst() {
  let rows = try! String(contentsOfFile: path, encoding: .utf8).split(separator: "\\n").map { Array($0) }
  let n = rows.count, scale = 8, quiet = 4, side = (n + quiet * 2) * scale
  var pixels = [UInt8](repeating: 255, count: side * side)
  for y in 0..<n { for x in 0..<n where rows[y][x] == "1" {
    for dy in 0..<scale { for dx in 0..<scale { pixels[((y + quiet) * scale + dy) * side + (x + quiet) * scale + dx] = 0 } }
  } }
  let provider = CGDataProvider(data: Data(pixels) as CFData)!
  let cg = CGImage(width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: side, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGBitmapInfo(rawValue: 0), provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
  let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
  let found = detector.features(in: CIImage(cgImage: cg)).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
  print(found.first.map { Data($0.utf8).base64EncodedString() } ?? "-")
}
`;
const script = join(dir, 'read.swift');
writeFileSync(script, swift);
const out = execFileSync('swift', [script, ...files.map((f) => f.file)], { encoding: 'utf8', maxBuffer: 1 << 24 }).trim().split('\n');

let failed = 0;
files.forEach((f, i) => {
  const got = out[i] === '-' ? null : Buffer.from(out[i] || '', 'base64').toString('utf8');
  const ok = got === f.text;
  if (!ok) failed += 1;
  console.log(`${ok ? 'pass' : 'FAIL'}  ${String(f.text.length).padStart(3)} chars → ${f.size}×${f.size} (version ${(f.size - 17) / 4})${ok ? '' : `  read: ${JSON.stringify(got)?.slice(0, 60)}`}`);
});
console.log(`\n${files.length - failed}/${files.length} QR codes read back exactly`);
process.exit(failed ? 1 : 0);
