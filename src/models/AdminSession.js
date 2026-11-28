import mongoose from "mongoose";

/*
 * One signed-in browser. Only a keyed hash of the cookie value is stored, so a
 * copy of the database cannot be used to sign in. Deleting the document ends
 * the session at once.
 */
const adminSessionSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    admin: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", required: true, index: true },
    // The TTL index removes expired sessions; lookups also check the date, since that index may not exist yet.
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    userAgent: { type: String, maxlength: 300 },
  },
  { timestamps: true }
);

export const AdminSession = mongoose.model("AdminSession", adminSessionSchema);
