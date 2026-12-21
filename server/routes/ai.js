"use strict";

const express = require("express");
const { GoogleGenAI } = require("@google/genai");
const { authRequired } = require("../security");

const router = express.Router();

const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const MAX_MESSAGE_LENGTH = 4000;

let geminiClient = null;

function getGeminiClient() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("Gemini API key is not configured.");
  }

  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
    });
  }

  return geminiClient;
}

// POST /api/ai/chat
router.post("/ai/chat", authRequired, async (req, res) => {
  try {
    // Only the designated admin account can use AI.
    const username = String(req.ctx.user.username || "").toLowerCase();

    if (username !== "admin") {
      return res.status(403).json({
        detail: "AI access is restricted to the designated administrator.",
      });
    }

    const message = String(req.body?.message || "").trim();

    if (!message) {
      return res.status(400).json({
        detail: "Please enter a message.",
      });
    }

    if (message.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({
        detail: "Message is too long. Maximum 4000 characters.",
      });
    }

    const ai = getGeminiClient();

    const result = await ai.interactions.create({
      model: MODEL,
      input: message,
      store: false,
    });

    return res.json({
      ok: true,
      reply: result.output_text || "No response received from Gemini.",
      model: MODEL,
    });

  } catch (error) {
    console.error("AI request failed:", error.message);

    return res.status(502).json({
      detail: "AI service is temporarily unavailable. Please try again.",
    });
  }
});

module.exports = router;
