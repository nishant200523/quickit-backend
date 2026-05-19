const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    phoneNumber: { type: String, unique: true, sparse: true },
    phoneSuffix: { type: String, unique: false },
    username: { type: String },
    email: {
      type: String,
      lowercase: true,
      validate: {
        validator: function (value) {
          return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
        },
        message: "Invalid email address format",
      },
    },
    emailOtp: { type: String },
    emailOtpExpiry: { type: Date },
    profilePicture: { type: String },
    about: { type: String },
    lastSeen: { type: Date },
    isOnline: { type: Boolean, default: false },
    isVerified: { type: Boolean, default: false },
    agreed: { type: Boolean, default: false },
    // E2E Encryption Fields
    identityPublicKey: { type: String, default: null }, // hex-encoded Curve25519 public key
    identityPrivateKey: { type: String, default: null }, // stored server-side for backup only (clients should manage locally)
    signedPrekey: {
      publicKey: { type: String, default: null },
      privateKey: { type: String, default: null },
      signature: { type: String, default: null }, // signed with identity key
      keyId: { type: String, default: null }, // UUID
      createdAt: { type: Date, default: null },
    },
    oneTimePrekeys: [
      {
        keyId: { type: String },
        publicKey: { type: String },
        privateKey: { type: String },
        used: { type: Boolean, default: false },
        usedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    e2eKeysGenerated: { type: Boolean, default: false }, // flag indicating keys have been initialized
  },
  { timestamps: true }
);

const User = mongoose.model("User", userSchema);
module.exports = User;
