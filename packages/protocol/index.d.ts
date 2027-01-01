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
export type VaultScope = {
  agent: string;
  vault: string;
  purpose: string;
  durationMinutes: number;
  role: "viewer";
};
export type VaultRequest = VaultScope & {
  account: Account;
  id: string;
  expiresAt: number;
  code: string;
};
export type VaultDecision = "approve" | "decline";
/** A signed request for consent. The request and receipt grant no access. */
export function createVaultRequest(
  desktop: Identity,
  phonePublicKey: string,
  randomBytes: RandomBytes,
  scope: VaultScope,
  account?: Account,
): string;
export function inspectVaultRequest(
  link: string,
  desktopPublicKey: string,
  phonePublicKey: string,
  account?: Account,
): VaultRequest;
export function decideVaultRequest(
  link: string,
  desktopPublicKey: string,
  phone: Identity,
  decision: VaultDecision,
  account?: Account,
): string;
/** The caller must consume the outstanding request once, for either result. */
export function verifyVaultReceipt(
  link: string,
  receipt: string,
  desktopPublicKey: string,
  phonePublicKey: string,
  account?: Account,
): VaultDecision;
/** Unpaired. The desktop key is ephemeral and does not identify a trusted agent. */
export type OnceRequest = VaultRequest & { desktop: string; remote: boolean };
export function createOnceRequest(
  randomBytes: RandomBytes,
  scope: VaultScope,
  account?: Account,
  remote?: boolean,
): string;
export function inspectOnceRequest(
  link: string,
  account?: Account,
): OnceRequest;
/** Supply a fresh identity for each decision. Never use a paired phone key. */
export function decideOnceRequest(
  link: string,
  phone: Identity,
  decision: VaultDecision,
  account?: Account,
): string;
/** Only v2 opts into this return. No sender identity is established. */
export function readRemoteDecision(
  link: string,
  receipt: string,
  account?: Account,
): VaultDecision;
/** Compare against the phone independently. Atomically consume the request once. */
export function verifyOnceReceipt(
  link: string,
  receipt: string,
  phoneFingerprint: string,
  account?: Account,
): VaultDecision;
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

export type GrantRequest = VaultRequest & { sender: string; key: string; topic: string };
export type GrantPending = { link: string; secret: Uint8Array; challenge: string };
export function createGrant(random: RandomBytes, scope: VaultScope, account?: Account): GrantPending;
export function inspectGrant(link: string, account: Account): GrantRequest;
export function matchesGrantCode(request: GrantRequest, challenge: string): boolean;
export function validAgentToken(token: string): boolean;
export function sealGrant(link: string, account: Account, code: string, token: string | null, random: RandomBytes): string;
export function openGrant(pending: GrantPending, account: Account, response: string): string | null;

export type DiscoveryScope = {
  agent: string;
  purpose: string;
  mode: "vaults" | "labels" | "usernames";
  terms: string[];
};
export type DiscoveryRequest = DiscoveryScope & Pick<GrantRequest, "account" | "id" | "topic" | "sender" | "key" | "expiresAt">;
export type DiscoveryRow = { vault: string; label?: string; username?: string };
export function createDiscovery(random: RandomBytes, scope: DiscoveryScope, account?: Account): GrantPending;
export function inspectDiscovery(link: string, account: Account): DiscoveryRequest;
export function matchesGrantCode(request: DiscoveryRequest, challenge: string): boolean;
export function rejectDiscovery(link: string, account: Account, code: string, random: RandomBytes): string;
export function openDiscovery(pending: GrantPending, account: Account, response: string): DiscoveryRow[] | null;
