import { z } from "zod";

export const loginSchema = z.object({
  body: z.object({
    email: z
      .string({ required_error: "Email is required", invalid_type_error: "Email must be text" })
      .trim()
      .min(1, "Email is required")
      .max(254, "Email is too long")
      // Checked only once the value is present, so an empty field gets one message.
      .pipe(z.string().email("Enter a valid email address"))
      .transform((value) => value.toLowerCase()),
    // bcrypt only reads the first 72 bytes; the cap also keeps hashing cheap to refuse.
    password: z
      .string({ required_error: "Password is required", invalid_type_error: "Password must be text" })
      .min(1, "Password is required")
      .max(128, "Password is too long"),
  }),
});
