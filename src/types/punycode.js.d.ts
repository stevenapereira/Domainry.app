declare module "punycode.js" {
  const punycode: {
    decode(input: string): string;
    encode(input: string): string;
    toASCII(input: string): string;
    toUnicode(input: string): string;
    ucs2: { decode(input: string): number[]; encode(codePoints: number[]): string };
    version: string;
  };
  export default punycode;
}
