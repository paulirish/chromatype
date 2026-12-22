export const WOFF2_SIGNATURE = 0x774f4632; // 'wOF2'

export function isWoff2(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0, false) === WOFF2_SIGNATURE;
}

export async function decompressWoff2(bytes: Uint8Array): Promise<Uint8Array> {
  const { default: decompress } = await import("wawoff2/decompress.js");
  const result = await decompress(bytes);
  // Copy out of wawoff2's shared Wasm HEAPU8 so subsequent calls cannot overwrite this buffer.
  return result instanceof Uint8Array ? result.slice() : new Uint8Array(result);
}

export async function compressWoff2(bytes: Uint8Array): Promise<Uint8Array> {
  const { default: compress } = await import("wawoff2/compress.js");
  const result = await compress(bytes);
  // Copy out of wawoff2's shared Wasm HEAPU8 so subsequent calls cannot overwrite this buffer.
  return result instanceof Uint8Array ? result.slice() : new Uint8Array(result);
}
