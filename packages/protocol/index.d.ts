export const scope: Request["scope"];
export const lifetime: number;
export type Account = string;
export function isProfileId(value: unknown): value is Account;
export type RandomBytes = (length: number) => Uint8Array;
export type Identity = { publicKey: string; secretKey: string };
export type Pairing = {
  name: "Demo workstation";
  publicKey: string;
  code: string;
  account: Account;
};
export type Request = {
  name: "Demo workstation";
  account: Account;
  id: string;
  expiresAt: number; // Unix seconds
  scope: "demo:example:signer:read";
  code: string;
};
export type Pending = { link: string; secretKey: string };
export function generateIdentity(randomBytes: RandomBytes): Identity;
export function fingerprint(publicKey: string): string;
export function pairingLink(desktop: Identity, account?: Account): string;
export function parsePairing(link: string): Pairing;
export function pairingResponse(
  link: string,
  phone: Identity,
  account?: Account,
): string;
export function verifyPairing(
  link: string,
  response: string,
  account?: Account,
): string;
export function createRequest(
  desktop: Identity,
  phonePublicKey: string,
  randomBytes: RandomBytes,
  account?: Account,
): Pending;
export function inspectRequest(
  link: string,
  desktopPublicKey: string,
  phonePublicKey: string,
  account?: Account,
): Request;
export function approveRequest(
  link: string,
  desktopPublicKey: string,
  phone: Identity,
  randomBytes: RandomBytes,
  account?: Account,
): string;
// The CLI owns atomic single consumption of pending state.
export function verifyReply(
  pending: Pending,
  reply: string,
  desktopPublicKey: string,
  phonePublicKey: string,
  account?: Account,
): true;
