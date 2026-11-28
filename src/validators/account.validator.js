import { z } from "zod";
import { THEMES } from "../constants/index.js";

/*
 * At least 10 characters with a letter, a number and a symbol. bcrypt reads
 * only the first 72 bytes, so longer passwords are refused rather than cut.
 */
const strongPassword = z
  .string({ required_error: "New password is required", invalid_type_error: "New password must be text" })
  .min(10, "Use at least 10 characters")
  .refine((value) => Buffer.byteLength(value) <= 72, "Use at most 72 characters")
  .refine((value) => /[A-Za-z]/.test(value), "Include at least one letter")
  .refine((value) => /\d/.test(value), "Include at least one number")
  .refine((value) => /[^A-Za-z0-9]/.test(value), "Include at least one symbol, like @ or #")
  .refine((value) => value.trim() === value, "Do not start or end with a space");

export const changePasswordSchema = z.object({
  body: z
    .object({
      currentPassword: z
        .string({ required_error: "Current password is required" })
        .min(1, "Current password is required")
        .max(128, "Current password is too long"),
      newPassword: strongPassword,
      confirmPassword: z
        .string({ required_error: "Confirm the new password" })
        .min(1, "Confirm the new password"),
    })
    .superRefine((value, ctx) => {
      if (value.newPassword !== value.confirmPassword) {
        ctx.addIssue({
          code: "custom",
          path: ["confirmPassword"],
          message: "The two new passwords do not match",
        });
      }
      if (value.newPassword === value.currentPassword) {
        ctx.addIssue({
          code: "custom",
          path: ["newPassword"],
          message: "The new password must be different from the current one",
        });
      }
    }),
});

export const updateSettingsSchema = z.object({
  body: z.object({
    theme: z.enum(THEMES, { errorMap: () => ({ message: `theme must be one of: ${THEMES.join(", ")}` }) }),
  }),
});
