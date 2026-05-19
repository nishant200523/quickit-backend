const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const aiController = require("../controllers/aiController");
const multer = require("multer");

const router = express.Router();
const audioUpload = multer({ dest: "uploads/" }).single("audio");

router.post("/transcribe", authMiddleware, audioUpload, aiController.transcribeAudio);
router.post("/enhance", authMiddleware, aiController.enhanceText);

module.exports = router;