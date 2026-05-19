const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
  {
    conversation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    receiver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    content: { type: String },
    // Encrypted payload for end-to-end messages
    encryptedContent: {
      ciphertext: { type: String, default: null },
      nonce: { type: String, default: null },
      messageNumber: { type: Number, default: null },
      isEncrypted: { type: Boolean, default: false },
    },
    mediaOriginalName: { type: String, default: null },
    mediaMimeType: { type: String, default: null },
    mediaSize: { type: Number, default: null },
    imageOrVideoUrl: { type: String },
    contentType: { type: String, enum: ["image", "video", "text"] },
    replyTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Message",
      default: null,
    },
    deletedFor: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: [],
      },
    ],
    deletedForEveryone: {
      type: Boolean,
      default: false,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reactions: [
      {
        user: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          required: true,
        },
        emoji: String,
      },
    ],
    messageStatus: { type: String, default: "send" },
  },
  { timestamps: true }
);

const Message = mongoose.model("Message", messageSchema);
module.exports = Message;
