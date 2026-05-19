const fs = require("fs/promises");

const GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";

const getGroqApiKey = () => {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is missing from environment variables");
  }

  return apiKey;
};

const transcribeAudioFile = async (file) => {
  const apiKey = getGroqApiKey();
  const audioBuffer = await fs.readFile(file.path);
  const formData = new FormData();

  formData.append(
    "file",
    new Blob([audioBuffer], { type: file.mimetype }),
    file.originalname
  );
  formData.append("model", "whisper-large-v3-turbo");

  const response = await fetch(GROQ_TRANSCRIBE_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: formData,
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Groq transcription failed: ${errorText}`);
  }

  const data = await response.json();
  return data.text || "";
};

const rewriteTextWithGroq = async (text, style) => {
  const apiKey = getGroqApiKey();
  const styleLabel = {
    professional: "professional, clear, polished",
    casual: "casual, friendly, natural",
    shorten: "shorter, more concise, direct",
    expand: "slightly expanded with helpful detail",
  }[style] || "professional, clear, polished";

  const response = await fetch(GROQ_CHAT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "llama-3.3-70b-versatile",
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content: [
            "You are a text rewriter. DO NOT answer questions or add new information.",
            "Only rewrite the provided user text to improve phrasing, tone, and clarity according to the requested style.",
            "If the input is a question, preserve it as a question — do not convert it into an answer.",
            "Return exactly the rewritten text and nothing else (no explanations, no headings, no extra punctuation).",
          ].join(" "),
        },
        {
          role: "user",
          content: `Rewrite the following user message in a ${styleLabel} tone. Do NOT answer it; only rephrase the original message and preserve its intent:\n\n${text}`,
        },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Groq rewrite failed: ${errorText}`);
  }

  const data = await response.json();
  return data?.choices?.[0]?.message?.content?.trim() || text;
};

module.exports = {
  transcribeAudioFile,
  rewriteTextWithGroq,
};