const nacl = require("tweetnacl");
const { v4: uuidv4 } = require("uuid");
const crypto = require("crypto");

/**
 * Signal Protocol-style cryptographic utilities
 * Uses Curve25519 for ECDH key agreement
 */

// ============ Key Generation ============

/**
 * Generate a Curve25519 key pair for identity or prekey usage
 * @returns {{ publicKey: string, privateKey: string }} hex-encoded keys
 */
const generateKeyPair = () => {
  const keyPair = nacl.box.keyPair();
  return {
    publicKey: Buffer.from(keyPair.publicKey).toString("hex"),
    privateKey: Buffer.from(keyPair.secretKey).toString("hex"),
  };
};

/**
 * Generate identity key pair (long-term, per user)
 * @returns {{ publicKey: string, privateKey: string }}
 */
const generateIdentityKeyPair = () => {
  return generateKeyPair();
};

/**
 * Generate signed prekey (medium-term, per user)
 * Signed with identity private key
 * @param {string} identityPrivateKeyHex - Hex-encoded identity private key
 * @returns {{ publicKey: string, privateKey: string, signature: string, keyId: string }}
 */
const generateSignedPrekey = (identityPrivateKeyHex) => {
  const prekey = generateKeyPair();
  const keyId = uuidv4();

  // Sign the prekey public key with identity private key
  const signature = signMessage(prekey.publicKey, identityPrivateKeyHex);

  return {
    publicKey: prekey.publicKey,
    privateKey: prekey.privateKey,
    signature,
    keyId,
  };
};

/**
 * Generate a batch of one-time prekeys
 * @param {number} count - Number of keys to generate (default: 100)
 * @returns {Array} array of { publicKey, privateKey, keyId }
 */
const generateOneTimePrekeys = (count = 100) => {
  const keys = [];
  for (let i = 0; i < count; i++) {
    const key = generateKeyPair();
    keys.push({
      publicKey: key.publicKey,
      privateKey: key.privateKey,
      keyId: uuidv4(),
    });
  }
  return keys;
};

// ============ Signing & Verification ============

/**
 * Sign a message using identity private key (HMAC-SHA256)
 * @param {string} message - Hex-encoded message to sign
 * @param {string} privateKeyHex - Hex-encoded private key
 * @returns {string} hex-encoded signature
 */
const signMessage = (message, privateKeyHex) => {
  const hmac = crypto.createHmac(
    "sha256",
    Buffer.from(privateKeyHex.slice(0, 64), "hex")
  );
  hmac.update(message);
  return hmac.digest("hex");
};

/**
 * Verify a signed prekey (returns true if valid)
 * @param {string} signedPrekeyPublicKey - Hex-encoded prekey public key
 * @param {string} signature - Hex-encoded signature
 * @param {string} identityPublicKeyHex - Hex-encoded identity public key
 * @returns {boolean}
 */
const verifySignedPrekey = (signedPrekeyPublicKey, signature, identityPublicKeyHex) => {
  const expected = signMessage(signedPrekeyPublicKey, identityPublicKeyHex);
  return expected === signature;
};

// ============ ECDH Key Agreement ============

/**
 * Perform Elliptic Curve Diffie-Hellman
 * @param {string} myPrivateKeyHex - My private key (Curve25519)
 * @param {string} theirPublicKeyHex - Their public key (Curve25519)
 * @returns {string} shared secret (32 bytes, hex)
 */
const performDH = (myPrivateKeyHex, theirPublicKeyHex) => {
  const myPrivateKey = Buffer.from(myPrivateKeyHex, "hex");
  const theirPublicKey = Buffer.from(theirPublicKeyHex, "hex");

  // Use NaCl's box to perform ECDH
  // Note: NaCl box uses Curve25519, we extract just the shared secret
  const sharedSecret = nacl.box.before(theirPublicKey, myPrivateKey);
  return Buffer.from(sharedSecret).toString("hex");
};

// ============ Key Derivation (HKDF) ============

/**
 * Derive keys using HKDF (Extract-and-Expand)
 * @param {string} inputKeyMaterial - Hex-encoded shared secret
 * @param {number} length - Number of bytes to derive
 * @param {string} salt - Optional salt (default: zeros)
 * @param {string} info - Optional context info
 * @returns {string} hex-encoded derived key
 */
const deriveKey = (inputKeyMaterial, length = 32, salt = null, info = "") => {
  const ikm = Buffer.from(inputKeyMaterial, "hex");
  const saltBuffer = salt ? Buffer.from(salt, "hex") : Buffer.alloc(0);
  const infoBuffer = Buffer.isBuffer(info) ? info : Buffer.from(String(info));
  const derived = crypto.hkdfSync("sha256", ikm, saltBuffer, infoBuffer, length);
  return Buffer.from(derived).toString("hex");
};

/**
 * KDF for chain key ratcheting (Single-step KDF)
 * Used in Double Ratchet algorithm
 * @param {string} chainKeyHex - Current chain key
 * @returns {{ messageKey: string, nextChainKey: string }}
 */
const kdChain = (chainKeyHex) => {
  const chainKey = Buffer.from(chainKeyHex, "hex");

  // messageKey = HMAC-SHA256(chainKey, 0x01)
  const hmac1 = crypto.createHmac("sha256", chainKey);
  hmac1.update(Buffer.from([0x01]));
  const messageKey = hmac1.digest();

  // nextChainKey = HMAC-SHA256(chainKey, 0x02)
  const hmac2 = crypto.createHmac("sha256", chainKey);
  hmac2.update(Buffer.from([0x02]));
  const nextChainKey = hmac2.digest();

  return {
    messageKey: messageKey.toString("hex"),
    nextChainKey: nextChainKey.toString("hex"),
  };
};

// ============ Encryption & Decryption ============

/**
 * Encrypt a message with AES-256-GCM
 * @param {string} plaintext - Text to encrypt
 * @param {string} keyHex - 32-byte encryption key (hex)
 * @returns {{ ciphertext: string, nonce: string }} both hex-encoded
 */
const encryptMessage = (plaintext, keyHex) => {
  const key = Buffer.from(keyHex, "hex");
  const nonce = crypto.randomBytes(12); // 96-bit nonce for GCM
  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);

  let ciphertext = cipher.update(plaintext, "utf8", "hex");
  ciphertext += cipher.final("hex");

  const authTag = cipher.getAuthTag();
  return {
    ciphertext: ciphertext + authTag.toString("hex"), // append auth tag
    nonce: nonce.toString("hex"),
  };
};

/**
 * Decrypt a message with AES-256-GCM
 * @param {string} ciphertextWithTag - Ciphertext + auth tag (hex)
 * @param {string} nonceHex - 12-byte nonce (hex)
 * @param {string} keyHex - 32-byte decryption key (hex)
 * @returns {string} plaintext
 */
const decryptMessage = (ciphertextWithTag, nonceHex, keyHex) => {
  const key = Buffer.from(keyHex, "hex");
  const nonce = Buffer.from(nonceHex, "hex");

  // Last 16 bytes are the auth tag
  const ciphertextBuffer = Buffer.from(ciphertextWithTag, "hex");
  const ciphertext = ciphertextBuffer.slice(0, -16).toString("hex");
  const authTag = ciphertextBuffer.slice(-16);

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(authTag);

  let plaintext = decipher.update(ciphertext, "hex", "utf8");
  plaintext += decipher.final("utf8");

  return plaintext;
};

// ============ Export All Functions ============

module.exports = {
  // Key generation
  generateKeyPair,
  generateIdentityKeyPair,
  generateSignedPrekey,
  generateOneTimePrekeys,

  // Signing
  signMessage,
  verifySignedPrekey,

  // ECDH
  performDH,

  // Key derivation
  deriveKey,
  kdChain,

  // Encryption/Decryption
  encryptMessage,
  decryptMessage,
};
