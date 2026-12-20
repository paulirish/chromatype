declare module "wawoff2" {
  export function compress(input: Uint8Array): Promise<Uint8Array>;
  export function decompress(input: Uint8Array): Promise<Uint8Array>;
  const wawoff2: {
    compress(input: Uint8Array): Promise<Uint8Array>;
    decompress(input: Uint8Array): Promise<Uint8Array>;
  };
  export default wawoff2;
}
