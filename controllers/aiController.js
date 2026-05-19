const response = require("../utils/responseHandler");
const {
  transcribeAudioFile,
  rewriteTextWithGroq,
} = require("../services/groqService");

const transcribeAudio = async (req, res) => {
  const file = req.file;

  try {
    if (!file) {
      return response(res, 400, "Audio file is required");
    }

    const transcript = await transcribeAudioFile(file);
    return response(res, 200, "Audio transcribed successfully", { transcript });
  } catch (error) {
    console.error(error);
    return response(res, 500, error.message || "Failed to transcribe audio");
  }
};

const enhanceText = async (req, res) => {
  const { text, style } = req.body;

  try {
    if (!text || !text.trim()) {
      return response(res, 400, "Text is required");
    }

    const enhancedText = await rewriteTextWithGroq(text.trim(), style);
    return response(res, 200, "Text enhanced successfully", { enhancedText });
  } catch (error) {
    console.error(error);
    return response(res, 500, error.message || "Failed to enhance text");
  }
};

module.exports = {
  transcribeAudio,
  enhanceText,
};