import { z } from 'zod';

const email = z.email().max(254).transform((value) => value.trim().toLowerCase());

export const signUpSchema = z.strictObject({
  email,
  /** La longitud es la única regla: una frase de paso larga es mejor que una regla de composición. */
  password: z.string().min(10).max(200),
  name: z.string().trim().min(1).max(120),
});
export type SignUp = z.infer<typeof signUpSchema>;

export const signInSchema = z.strictObject({
  email,
  password: z.string().min(1).max(200),
});
export type SignIn = z.infer<typeof signInSchema>;

export const refreshSchema = z.strictObject({
  refreshToken: z.string().min(1).max(2000),
});
export type Refresh = z.infer<typeof refreshSchema>;
