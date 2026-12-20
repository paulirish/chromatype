import wawoff2 from "wawoff2";

export const WOFF2_SIGNATURE = 0x774f4632; // 'wOF2'

export function isWoff2(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0, false) === WOFF2_SIGNATURE;
}

export async function decompressWoff2(bytes: Uint8Array): Promise<Uint8Array> {
  const result = await wawoff2.decompress(bytes);
  return result instanceof Uint8Array ? result : new Uint8Array(result);
}

export async function compressWoff2(bytes: Uint8Array): Promise<Uint8Array> {
  const result = await wawoff2.compress(bytes);
  return result instanceof Uint8Array ? result : new Uint8Array(result);
}
