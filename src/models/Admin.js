import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { ADMIN_ROLES, ADMIN_STATUS } from "../constants/index.js";

const adminSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // bcrypt hash; never selected unless asked for explicitly.
    password: { type: String, required: true, select: false },
    role: { type: String, enum: ADMIN_ROLES, default: "super_admin" },
    // A disabled account cannot sign in and its sessions stop working.
    status: { type: String, enum: ADMIN_STATUS, default: "active" },
    passwordChangedAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true }
);

adminSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();
  this.password = await bcrypt.hash(this.password, 12);
  if (!this.isNew) this.passwordChangedAt = new Date();
  next();
});

adminSchema.methods.comparePassword = async function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

/* Accounts created before roles were renamed have role "admin" and no status. */
export const isActiveSuperAdmin = (admin) =>
  Boolean(admin) && admin.status !== "disabled" && ["super_admin", "admin"].includes(admin.role);

export const Admin = mongoose.model("Admin", adminSchema);
