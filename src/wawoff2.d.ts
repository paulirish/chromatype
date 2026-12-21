declare module "wawoff2" {
  export function compress(input: Uint8Array): Promise<Uint8Array>;
  export function decompress(input: Uint8Array): Promise<Uint8Array>;
  const wawoff2: {
    compress(input: Uint8Array): Promise<Uint8Array>;
    decompress(input: Uint8Array): Promise<Uint8Array>;
  };
  export default wawoff2;
}

declare module "wawoff2/compress.js" {
  function compress(input: Uint8Array): Promise<Uint8Array>;
  export default compress;
}

declare module "wawoff2/decompress.js" {
  function decompress(input: Uint8Array): Promise<Uint8Array>;
  export default decompress;
}
