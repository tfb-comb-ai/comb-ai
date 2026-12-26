import { ApiError } from "./api";







export function signedOut(error: unknown): boolean {
  return error instanceof ApiError && error.isAuthError;
}
