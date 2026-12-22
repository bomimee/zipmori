import { File } from 'expo-file-system';
import type { PhotoType } from '../photos';

// Test helpers (not a test file): photo bytes that start like a real JPG·PNG·WEBP, and the file module that reads them.
// A test file that uses fileReads must also call jest.mock('expo-file-system', () => ({ File: jest.fn() })).

const ascii = (text: string) => [...text].map((letter) => letter.charCodeAt(0));
const heads: Record<PhotoType, number[]> = {
  'image/jpeg': [0xff, 0xd8, 0xff, 0xe0],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/webp': [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP')],
};

/** `size` bytes that start like a `type` file (fewer when `size` is smaller than its signature). */
export function imageBytes(type: PhotoType = 'image/jpeg', size = 1024): ArrayBuffer {
  const bytes = new Uint8Array(size);
  bytes.set(heads[type].slice(0, size));
  return bytes.buffer;
}

/** Bytes that are no image: what expo/fetch answered for a picked file it could not open. */
export const notFoundBytes = () => new Uint8Array(ascii('File not found')).buffer;

/** Every File the code makes reads `read()`: bytes, or a rejection for a file that cannot be read. */
export function fileReads(read: () => Promise<ArrayBuffer>) {
  jest.mocked(File).mockImplementation(() => ({ arrayBuffer: read }) as never);
}
