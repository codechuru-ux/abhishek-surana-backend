import { cloudinary, cloudinarySettings } from "../config/cloudinary.js";

/*
 * The single place that talks to Cloudinary's Upload API. The SDK signs the
 * request; the request itself is sent here so that Cloudinary's own error
 * message (e.g. "missing permissions") always reaches the log. The SDK's
 * stream uploader reports some answers only as "unexpected status code".
 *
 * Resolves with Cloudinary's JSON result once the file is stored, or rejects
 * with { http_code, message, name }. Tests replace `upload` and `destroy`.
 */
export const cloudinaryTransport = {
  async upload(buffer, { folder, timeoutMs }) {
    const { cloudName, apiKey, apiSecret } = cloudinarySettings;
    const params = {
      folder,
      overwrite: false,
      timestamp: Math.round(Date.now() / 1000),
      unique_filename: true,
    };
    const signature = cloudinary.utils.api_sign_request(params, apiSecret);

    const form = new FormData();
    form.append("file", new Blob([buffer]), "upload");
    for (const [key, value] of Object.entries(params)) form.append(key, String(value));
    form.append("api_key", apiKey);
    form.append("signature", signature);

    let response;
    try {
      response = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
        {
          method: "POST",
          body: form,
          signal: AbortSignal.timeout(timeoutMs),
        }
      );
    } catch (error) {
      const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
      throw Object.assign(new Error(timedOut ? "Request Timeout" : error?.cause?.code || error?.message), {
        name: timedOut ? "TimeoutError" : "NetworkError",
        http_code: timedOut ? 499 : undefined,
      });
    }

    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    if (!response.ok) {
      throw Object.assign(
        new Error(body?.error?.message || `Cloudinary answered ${response.status} without a JSON body`),
        { http_code: response.status, name: "CloudinaryError" }
      );
    }
    if (!body)
      throw Object.assign(new Error("Cloudinary returned a non-JSON success"), { name: "CloudinaryError" });
    return body;
  },

  destroy(publicId) {
    return cloudinary.uploader.destroy(publicId, { resource_type: "image", invalidate: true });
  },
};
