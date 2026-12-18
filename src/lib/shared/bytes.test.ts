import { expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64, bytesToHex } from './bytes';

const sample = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 0xff);
const reference = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

it('encodes every padding case the same way btoa does', () => {
  for (let length = 0; length <= 70; length++) expect(bytesToBase64(sample(length))).toBe(reference(sample(length)));
});

it('encodes only the visible window of a view', () => {
  const view = new Uint8Array(sample(40).buffer, 5, 17);
  expect(bytesToBase64(view)).toBe(reference(view));
});

it('encodes large chunks and decodes them back unchanged', () => {
  const bytes = new Uint8Array(3 * 1024 * 1024 + 2).map((_, i) => (i * 7) & 0xff);
  const text = bytesToBase64(bytes);
  expect(text.length).toBe(Math.ceil(bytes.length / 3) * 4);
  const back = base64ToBytes(text);
  expect(back.length).toBe(bytes.length);
  expect(back.every((value, i) => value === bytes[i])).toBe(true);
});

it('rejects invalid base64 when decoding', () => {
  expect(() => base64ToBytes('not base64!')).toThrow();
  expect(base64ToBytes('')).toEqual(new Uint8Array(0));
});

it('writes two lowercase hex digits per byte', () => {
  expect(bytesToHex(Uint8Array.of(0, 1, 15, 16, 171, 255))).toBe('00010f10abff');
  expect(bytesToHex(new Uint8Array(0))).toBe('');
});
