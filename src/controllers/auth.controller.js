import { AuthService, publicAdmin } from "../services/auth.service.js";
import { SessionService } from "../services/session.service.js";
import { checkCsrf } from "../middlewares/auth.middleware.js";
import { env } from "../config/env.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const clearCookie = (res) => {
  // The same attributes as when it was set (Partitioned included), or the browser keeps it.
  const { httpOnly, secure, sameSite, partitioned, path } = SessionService.cookieOptions();
  res.clearCookie(env.SESSION_COOKIE.name, { httpOnly, secure, sameSite, partitioned, path });
};

export class AuthController {
  static login = asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    const { admin, token } = await AuthService.login(email, password, req.get("user-agent"));

    // A new session every time: a session id planted before login is never reused.
    await SessionService.destroy(SessionService.readToken(req));
    res.cookie(env.SESSION_COOKIE.name, token, SessionService.cookieOptions());

    return ApiResponse.success(res, "Signed in", { admin, csrfToken: SessionService.csrfToken(token) });
  });

  /* Ends the session on the server, then removes the cookie. */
  static logout = asyncHandler(async (req, res) => {
    const token = SessionService.readToken(req);
    if (await SessionService.find(token)) {
      checkCsrf(req, token);
      await SessionService.destroy(token);
    }
    clearCookie(res);
    return ApiResponse.success(res, "Signed out");
  });

  static getMe = asyncHandler(async (req, res) => {
    return ApiResponse.success(res, "Signed in", {
      admin: publicAdmin(req.admin),
      csrfToken: SessionService.csrfToken(req.sessionToken),
    });
  });
}
