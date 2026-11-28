import { v2 as cloudinary } from "cloudinary";
import { env } from "./env.js";

const cloudName = env.CLOUDINARY_CLOUD_NAME.trim();
const apiKey = env.CLOUDINARY_API_KEY.trim();
const apiSecret = env.CLOUDINARY_API_SECRET.trim();

/*
 * The "Cloud name" from the Cloudinary dashboard is lowercase letters, digits,
 * "-" and "_". A display name such as "Abhishek Surana" is not a cloud name and
 * makes Cloudinary refuse every request ("cloud_name mismatch").
 */
const problems = [];
if (!/^[a-z0-9][a-z0-9_-]*$/i.test(cloudName)) {
  problems.push(
    "CLOUDINARY_CLOUD_NAME is not a valid Cloudinary cloud name (it must not contain spaces). " +
      "Copy the 'Cloud name' shown on the Cloudinary dashboard, not the account's display name."
  );
}
if (!/^\d{6,20}$/.test(apiKey)) problems.push("CLOUDINARY_API_KEY does not look like a Cloudinary API key.");
if (apiSecret.length < 10) problems.push("CLOUDINARY_API_SECRET looks too short.");

/* A configuration problem found without contacting Cloudinary, or null. Never contains secret values. */
export const cloudinaryConfigProblem = problems.length ? problems.join(" ") : null;

cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });

/* Trimmed values for the upload request. Never log or return these. */
export const cloudinarySettings = { cloudName, apiKey, apiSecret };

export { cloudinary };
