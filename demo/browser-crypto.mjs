import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
export const randomUUID = () => crypto.randomUUID();
export function randomBytes(size) {
  const b = crypto.getRandomValues(new Uint8Array(size));
  return {
    toString() {
      return btoa(String.fromCharCode(...b))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replaceAll("=", "");
    },
  };
}
export function createHash() {
  return {
    update(str) {
      return {
        digest() {
          return bytesToHex(sha256(new TextEncoder().encode(str)));
        },
      };
    },
  };
}
export function createCipheriv() {
  throw Error("Credential storage is unavailable in demo mode.");
}
export const createDecipheriv = createCipheriv;
