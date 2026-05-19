const User = require("../models/User");
const response = require("../utils/responseHandler");
const {
  generateIdentityKeyPair,
  generateSignedPrekey,
  generateOneTimePrekeys,
  verifySignedPrekey,
} = require("../services/cryptoService");

/**
 * Register E2E encryption keys for a user
 * Generates identity key, signed prekey, and OTP keys
 * Called once during signup/first setup
 */
const registerKeys = async (req, res) => {
  try {
    const userId = req.user.userId;
    const user = await User.findById(userId);

    if (!user) {
      return response(res, 404, "User not found");
    }

    // Check if keys are already registered
    if (user.e2eKeysGenerated) {
      return response(res, 400, "E2E keys already registered for this user");
    }

    // Generate identity key pair
    const identityKeyPair = generateIdentityKeyPair();

    // Generate signed prekey
    const signedPrekeyData = generateSignedPrekey(identityKeyPair.privateKey);

    // Generate batch of OTP keys (100)
    const otpKeys = generateOneTimePrekeys(100);

    // Update user document with generated keys
    user.identityPublicKey = identityKeyPair.publicKey;
    user.identityPrivateKey = identityKeyPair.privateKey; // stored for backup only
    user.signedPrekey = {
      publicKey: signedPrekeyData.publicKey,
      privateKey: signedPrekeyData.privateKey,
      signature: signedPrekeyData.signature,
      keyId: signedPrekeyData.keyId,
      createdAt: new Date(),
    };
    user.oneTimePrekeys = otpKeys.map((key) => ({
      keyId: key.keyId,
      publicKey: key.publicKey,
      privateKey: key.privateKey,
      used: false,
    }));
    user.e2eKeysGenerated = true;

    await user.save();

    // Return public keys to client (never send private keys)
    return response(res, 200, "E2E encryption keys registered successfully", {
      identityPublicKey: identityKeyPair.publicKey,
      signedPrekey: {
        publicKey: signedPrekeyData.publicKey,
        signature: signedPrekeyData.signature,
        keyId: signedPrekeyData.keyId,
      },
      oneTimePrekeysCount: otpKeys.length,
      message:
        "Store these public keys. Private keys are managed on your device.",
    });
  } catch (error) {
    console.error("Error registering keys:", error);
    return response(res, 500, error.message || "Failed to register encryption keys");
  }
};

/**
 * Get prekey bundle for a user (for initiating key exchange)
 * Called by other users before establishing a session
 * Returns: identity public key, signed prekey, and one unused OTP key
 */
const getPrekeyBundle = async (req, res) => {
  try {
    const { userId } = req.params;

    const user = await User.findById(userId).select(
      "identityPublicKey signedPrekey oneTimePrekeys"
    );

    if (!user) {
      return response(res, 404, "User not found");
    }

    if (!user.identityPublicKey) {
      return response(res, 400, "User has not registered E2E encryption keys");
    }

    // Find an unused OTP key
    const unusedOtpIndex = user.oneTimePrekeys.findIndex((key) => !key.used);
    if (unusedOtpIndex === -1) {
      return response(
        res,
        400,
        "User has no available OTP keys. Request with backup key."
      );
    }

    const otpKey = user.oneTimePrekeys[unusedOtpIndex];

    // Bundle for X3DH key exchange
    const prekeyBundle = {
      userId: user._id,
      identityPublicKey: user.identityPublicKey,
      signedPrekey: {
        publicKey: user.signedPrekey.publicKey,
        signature: user.signedPrekey.signature,
        keyId: user.signedPrekey.keyId,
      },
      oneTimePrekey: {
        publicKey: otpKey.publicKey,
        keyId: otpKey.keyId,
      },
    };

    return response(
      res,
      200,
      "Prekey bundle retrieved successfully",
      prekeyBundle
    );
  } catch (error) {
    console.error("Error fetching prekey bundle:", error);
    return response(res, 500, error.message || "Failed to fetch prekey bundle");
  }
};

/**
 * Mark an OTP key as used (after successful key exchange)
 */
const markOtpKeyUsed = async (req, res) => {
  try {
    const { userId, otpKeyId } = req.body;

    const user = await User.findById(userId);

    if (!user) {
      return response(res, 404, "User not found");
    }

    const otpKey = user.oneTimePrekeys.find((key) => key.keyId === otpKeyId);

    if (!otpKey) {
      return response(res, 404, "OTP key not found");
    }

    otpKey.used = true;
    otpKey.usedBy = req.user.userId; // who used it
    otpKey.usedAt = new Date();

    await user.save();

    return response(res, 200, "OTP key marked as used");
  } catch (error) {
    console.error("Error marking OTP key as used:", error);
    return response(res, 500, error.message || "Failed to mark OTP key as used");
  }
};

/**
 * Get key count stats (for monitoring prekey availability)
 */
const getKeyStats = async (req, res) => {
  try {
    const userId = req.user.userId;
    const user = await User.findById(userId).select(
      "e2eKeysGenerated signedPrekey oneTimePrekeys"
    );

    if (!user) {
      return response(res, 404, "User not found");
    }

    const unusedOtpCount = user.oneTimePrekeys.filter((k) => !k.used).length;
    const usedOtpCount = user.oneTimePrekeys.length - unusedOtpCount;

    return response(res, 200, "Key statistics retrieved", {
      e2eKeysGenerated: user.e2eKeysGenerated,
      signedPrekeyExists: !!user.signedPrekey.publicKey,
      unusedOtpKeys: unusedOtpCount,
      usedOtpKeys: usedOtpCount,
      totalOtpKeys: user.oneTimePrekeys.length,
      needsRefresh: unusedOtpCount < 50, // Flag for client: regenerate OTP keys
    });
  } catch (error) {
    console.error("Error fetching key stats:", error);
    return response(res, 500, error.message || "Failed to fetch key statistics");
  }
};

/**
 * Regenerate OTP keys (called when count drops below threshold)
 */
const regenerateOtpKeys = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { count } = req.body; // default 100

    const user = await User.findById(userId);

    if (!user) {
      return response(res, 404, "User not found");
    }

    // Generate new OTP keys
    const newOtpKeys = generateOneTimePrekeys(count || 100);

    // Append to existing (don't clear old ones yet)
    user.oneTimePrekeys.push(
      ...newOtpKeys.map((key) => ({
        keyId: key.keyId,
        publicKey: key.publicKey,
        privateKey: key.privateKey,
        used: false,
      }))
    );

    await user.save();

    return response(res, 200, "OTP keys regenerated successfully", {
      newKeysGenerated: newOtpKeys.length,
      totalOtpKeys: user.oneTimePrekeys.length,
    });
  } catch (error) {
    console.error("Error regenerating OTP keys:", error);
    return response(
      res,
      500,
      error.message || "Failed to regenerate OTP keys"
    );
  }
};

module.exports = {
  registerKeys,
  getPrekeyBundle,
  markOtpKeyUsed,
  getKeyStats,
  regenerateOtpKeys,
};
