import { env } from "../config/env.js";

export const REFRESH_TOKEN_COOKIE_NAME = "refreshToken";

const getBaseCookieOptions = () => ({
    httpOnly: true,
    secure: env.NODE_ENV === "production" || env.COOKIE_SAME_SITE === "none",
    sameSite: env.COOKIE_SAME_SITE,
    path: "/api/users",
});

export const setRefreshTokenCookie = (res, token, expiresAt) => {
    res.cookie(REFRESH_TOKEN_COOKIE_NAME, token, {
        ...getBaseCookieOptions(),
        expires: expiresAt,
    });
};

export const clearRefreshTokenCookie = (res) => {
    res.clearCookie(REFRESH_TOKEN_COOKIE_NAME, getBaseCookieOptions());
};
