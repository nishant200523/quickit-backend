const multer = require("multer");
const cloudinary = require("cloudinary").v2;
const dotenv = require("dotenv");
const fs = require("fs");

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const uploadFileToCloudinary = (file, uploadOptions = {}) => {
  const resourceType =
    uploadOptions.resourceType ||
    (file.mimetype.startsWith("video")
      ? "video"
      : file.mimetype.startsWith("image")
      ? "image"
      : "raw");

  const options = {
    resource_type: resourceType,
  };

  if (uploadOptions.filenameOverride) {
    options.filename_override = uploadOptions.filenameOverride;
  }

  if (uploadOptions.publicId) {
    options.public_id = uploadOptions.publicId;
  }

  if (uploadOptions.useFilename) {
    options.use_filename = true;
  }

  if (uploadOptions.uniqueFilename !== undefined) {
    options.unique_filename = uploadOptions.uniqueFilename;
  }

  return new Promise((resolve, reject) => {
    const uploader = resourceType === "video"
      ? cloudinary.uploader.upload_large
      : cloudinary.uploader.upload;

    uploader(file.path, options, (error, result) => {
      fs.unlink(file.path, () => {});
      if (error) {
        return reject(error);
      }
      resolve(result);
    });
  });
};

const multerMiddleware = multer({ dest: "uploads/" }).single("media");

module.exports = {
  uploadFileToCloudinary,
  multerMiddleware,
};
