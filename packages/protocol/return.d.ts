export function returnTopic(link: string): string;
export function sealReturn(
  link: string,
  receipt: string,
  randomBytes: (length: number) => Uint8Array,
): string;
export function openReturn(link: string, sealed: string): string;
