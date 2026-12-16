import { z } from "zod";

export const loginSchema = z.object({
  // ASCII only: the column's utf8mb4_unicode_ci collation matches "dána" to "dana", and the login delay must key
  // every spelling that reaches one row to one record. In ASCII that collation is just case-folding.
  email: z.string().trim().min(1, "יש להזין אימייל").max(255).regex(/^[\x21-\x7E]+$/, "כתובת אימייל לא תקינה"),
  password: z.string().min(1, "יש להזין סיסמה").max(255),
});

export type LoginBody = z.infer<typeof loginSchema>;
