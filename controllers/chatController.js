const { uploadFileToCloudinary } = require("../config/cloudinaryConfig");
const Conversation = require("../models/Conversation");
const response = require("../utils/responseHandler");
const Message = require("../models/Message");
const SessionKey = require("../models/SessionKey");

exports.sendMessage = async (req, res) => {
  try {
    const pickLast = (value) =>
      Array.isArray(value) ? value[value.length - 1] : value;

    const encryptedFlag = pickLast(req.body.encrypted);
    const encryptedCiphertext = pickLast(req.body.ciphertext);
    const encryptedNonce = pickLast(req.body.nonce);
    const encryptedMessageNumber = pickLast(req.body.messageNumber);

    const {
      senderId,
      receiverId,
      content,
      messageStatus,
      replyTo,
      mediaOriginalName,
      mediaMimeType,
      mediaSize,
    } = req.body;
    const file = req.file;

    const participants = [senderId, receiverId].sort();
    //check if conversation already exists
    let conversation = await Conversation.findOne({
      participants: participants,
    });

    if (!conversation) {
      conversation = new Conversation({
        participants,
      });
      await conversation.save();
    }

    let imageOrVideoUrl = null;
    let contentType = null;
    const isEncrypted = encryptedFlag === "true" || encryptedFlag === true;
    const resolvedMediaMimeType = mediaMimeType || file?.mimetype || null;
    const resolvedMediaName = mediaOriginalName || file?.originalname || null;
    const hasEncryptedPayload =
      isEncrypted && (encryptedCiphertext || encryptedNonce || encryptedMessageNumber);

    //handle file upload
    if (file) {
      const uploadFile = await uploadFileToCloudinary(file, {
        resourceType: isEncrypted ? "raw" : undefined,
        filenameOverride: isEncrypted ? file.originalname : resolvedMediaName,
        useFilename: true,
        uniqueFilename: true,
      });
      if (!uploadFile?.secure_url) {
        return response(res, 400, "Failed to upload media");
      }
      imageOrVideoUrl = uploadFile?.secure_url;

      if ((resolvedMediaMimeType || file.mimetype).startsWith("image")) {
        contentType = "image";
      } else if ((resolvedMediaMimeType || file.mimetype).startsWith("video")) {
        contentType = "video";
      } else {
        return response(res, 400, "Unsupported file type");
      }
    } else if (content?.trim() || hasEncryptedPayload) {
      contentType = "text";
    } else {
      return response(res, 400, "Message content is required");
    }

    // Build message payload depending on whether it's encrypted
    const encryptedPayload = isEncrypted
      ? {
          ciphertext: encryptedCiphertext || null,
          nonce: encryptedNonce || null,
          messageNumber: encryptedMessageNumber ? Number(encryptedMessageNumber) : null,
          isEncrypted: true,
        }
      : { isEncrypted: false };

    const message = new Message({
      conversation: conversation?._id,
      sender: senderId,
      receiver: receiverId,
      content: isEncrypted ? null : content,
      encryptedContent: encryptedPayload,
      mediaOriginalName: resolvedMediaName,
      mediaMimeType: resolvedMediaMimeType,
      mediaSize: mediaSize ? Number(mediaSize) : null,
      contentType,
      imageOrVideoUrl,
      messageStatus,
      replyTo: replyTo || null,
    });

    await message.save();

    conversation.lastMessage = message?._id;

    conversation.unreadCount += 1;
    await conversation.save();

    const populatedMessage = await Message.findOne(message?._id)
      .populate("sender", "username profilePicture")
      .populate("receiver", "username profilePicture")
      .populate({
        path: "replyTo",
        populate: {
          path: "sender",
          select: "username"
        }
      });

    //emit socket event for realtime
    if (req.io && req.socketUserMap) {
      const receiverSocketId = req.socketUserMap.get(receiverId);
      if (receiverSocketId) {
        req.io.to(receiverSocketId).emit("receive_message", populatedMessage);
        message.messageStatus = "delivered";
        await message.save();
      }
    }

    return response(res, 201, "Message send successfully", populatedMessage);
  } catch (error) {
    console.error(error);
    return response(res, 500, "Internal server error");
  }
};

//get all conversation

exports.getConversation = async (req, res) => {
  const userId = req.user.userId;
  try {
    let conversation = await Conversation.find({
      participants: userId,
    })
      .populate("participants", "username profilePicture isOnline lastSeen")
      .populate({
        path: "lastMessage",
        populate: {
          path: "sender receiver",
          select: "username profilePicture",
        },
      })
      .sort({ updatedAt: -1 });

    return response(res, 201, "Conversation get successfully", conversation);
  } catch (error) {
    console.error(error);
    return response(res, 500, "Internal server error");
  }
};

//get messages of specific conversation
exports.getMessages = async (req, res) => {
  const { conversationId } = req.params;
  const userId = req.user.userId;
  try {
    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
      return response(res, 404, "Conversation not found");
    }

    if (!conversation.participants.includes(userId)) {
      return response(res, 403, "Not authorized to view this conversation");
    }

    const messages = await Message.find({
      conversation: conversationId,
      deletedFor: { $nin: [userId] },
    })
      .populate("sender", "username profilePicture")
      .populate("receiver", "username profilePicture")
      .populate({
        path: "replyTo",
        populate: {
          path: "sender",
          select: "username"
        }
      })
      .sort("createdAt");

    await Message.updateMany(
      {
        conversation: conversationId,
        receiver: userId,
        messageStatus: { $in: ["send", "delivered"] },
      },
      { $set: { messageStatus: "read" } }
    );

    conversation.unreadCount = 0;
    await conversation.save();

    return response(res, 200, "Message retrived", messages);
  } catch (error) {
    console.error(error);
    return response(res, 500, "Internal server error");
  }
};

exports.markAsRead = async (req, res) => {
  const { messageIds } = req.body;
  const userId = req.user.userId;

  try {
    //get relevant message to determine senders
    let messages = await Message.find({
      _id: { $in: messageIds },
      receiver: userId,
    });

    await Message.updateMany(
      { _id: { $in: messageIds }, receiver: userId },
      { $set: { messageStatus: "read" } }
    );

    //notify to original sender
    if (req.io && req.socketUserMap) {
      for (const message of messages) {
        const senderSocketId = req.socketUserMap.get(message.sender.toString());
        if (senderSocketId) {
          const updatedMessage = {
            _id: message._id,
            messageStatus: "read",
          };
          // Emit the status update event that frontend listens for
          req.io.to(senderSocketId).emit("message_status_update", updatedMessage);
          // Also keep legacy event for compatibility
          req.io.to(senderSocketId).emit("message_read", updatedMessage);
          await message.save();
        }
      }
    }

    return response(res, 200, "Messages marked as read", messages);
  } catch (error) {
    console.error(error);
    return response(res, 500, "Internal server error");
  }
};

exports.deleteMessage = async (req, res) => {
  const { messageId } = req.params;
  const userId = req.user.userId;
  const scope = String(req.query.scope || req.body?.scope || "everyone").toLowerCase();
  const deleteWindowMs = 15 * 60 * 1000;
  try {
    const message = await Message.findById(messageId);
    if (!message) {
      return response(res, 404, "Message not found");
    }

    const isSender = message.sender.toString() === userId;
    const isReceiver = message.receiver.toString() === userId;

    if (!isSender && !isReceiver) {
      return response(res, 403, "Not authorized to delete this message");
    }

    if (scope === "me") {
      const deletedFor = new Set((message.deletedFor || []).map((id) => id.toString()));
      deletedFor.add(userId);
      message.deletedFor = Array.from(deletedFor);
      await message.save();

      if (req.io && req.socketUserMap) {
        const mySocketId = req.socketUserMap.get(userId);
        if (mySocketId) {
          req.io.to(mySocketId).emit("message_deleted", { deletedMessageId: messageId });
        }
      }

      return response(res, 200, "Message deleted for you");
    }

    if (!isSender) {
      return response(res, 403, "Only the sender can delete this message for everyone");
    }

    if (message.deletedForEveryone) {
      return response(res, 200, "Message already deleted for everyone");
    }

    const createdAt = message.createdAt ? new Date(message.createdAt).getTime() : null;
    const isWithinDeleteWindow = createdAt && Date.now() - createdAt <= deleteWindowMs;

    if (!isWithinDeleteWindow) {
      return response(res, 400, "Messages can only be deleted for everyone within 15 minutes of sending");
    }

    message.deletedForEveryone = true;
    message.deletedAt = new Date();
    message.deletedBy = userId;
    message.content = null;
    message.imageOrVideoUrl = null;
    message.mediaOriginalName = null;
    message.mediaMimeType = null;
    message.mediaSize = null;
    message.contentType = "text";
    await message.save();

    if (req.io && req.socketUserMap) {
      const participantIds = [message.sender.toString(), message.receiver.toString()];
      participantIds.forEach((participantId) => {
        const socketId = req.socketUserMap.get(participantId);
        if (socketId) {
          req.io.to(socketId).emit("message_deleted", {
            deletedMessageId: messageId,
            scope: "everyone",
            deletedForEveryone: true,
            deletedAt: message.deletedAt,
          });
        }
      });
    }

    return response(res, 200, "Message deleted for everyone");
  } catch (error) {
    console.error(error);
    return response(res, 500, "Internal server error");
  }
};

exports.deleteConversation = async (req, res) => {
  const { conversationId } = req.params;
  const userId = req.user.userId;

  try {
    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
      return response(res, 404, "Conversation not found");
    }

    const isParticipant = conversation.participants.some(
      (participantId) => participantId.toString() === userId
    );

    if (!isParticipant) {
      return response(res, 403, "Not authorized to delete this conversation");
    }

    const participantIds = conversation.participants.map((id) => id.toString());

    await Message.deleteMany({ conversation: conversationId });
    await SessionKey.deleteMany({ conversation: conversationId });
    await conversation.deleteOne();

    if (req.io) {
      participantIds.forEach((participantId) => {
        req.io.to(participantId).emit("conversation_deleted", { conversationId });
      });
    }

    return response(res, 200, "Conversation deleted successfully", { conversationId });
  } catch (error) {
    console.error(error);
    return response(res, 500, "Internal server error");
  }
};
