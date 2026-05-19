const mongoose = require("mongoose");

const sessionKeySchema = new mongoose.Schema(
  {
    conversation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
    },
    participants: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
      },
    ],
    version: { type: Number, default: 1 }, // incremented on ratchet/reset
    rootKey: { type: String }, // encrypted hex string, never transmitted in plaintext
    chainKeySending: { type: String }, // encrypted, used to derive message keys (sender side)
    chainKeyReceiving: { type: String }, // encrypted, used to derive message keys (receiver side)
    messageNumbers: new mongoose.Schema(
      {}, // dynamic object: { userId1: 42, userId2: 35 }
      { _id: false }
    ), // track message count per sender for replay protection
    ephemeralPublicKey: { type: String }, // ephemeral key used in initial exchange, for ratcheting
    isInitialized: { type: Boolean, default: false }, // true after X3DH
    lastRatchetAt: { type: Date, default: null }, // timestamp of last key ratchet
  },
  { timestamps: true }
);

const SessionKey = mongoose.model("SessionKey", sessionKeySchema);
module.exports = SessionKey;
