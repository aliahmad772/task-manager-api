import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

import { env } from "../src/config/env.js";
import { authenticate } from "../src/middleware/auth.middleware.js";
import { requireTrustedOrigin } from "../src/middleware/requireTrustedOrigin.js";
import { prisma } from "../src/config/prisma.js";
import { loginUser, refreshUserSession } from "../src/services/user.service.js";
import { AppError } from "../src/utils/AppError.js";
import {
    clearRefreshTokenCookie,
    REFRESH_TOKEN_COOKIE_NAME,
    setRefreshTokenCookie,
} from "../src/utils/authCookie.js";
import { hashRefreshToken } from "../src/utils/refreshToken.js";
import { generateAccessToken } from "../src/utils/jwt.js";

const withPrismaStubs = async (stubs, callback) => {
    const originals = stubs.map(([target, key]) => [target, key, target[key]]);

    for (const [target, key, implementation] of stubs) {
        target[key] = implementation;
    }

    try {
        return await callback();
    } finally {
        for (const [target, key, original] of originals) {
            target[key] = original;
        }
    }
};

test("login creates a persisted session and returns a hashed refresh-token pair", async () => {
    const originalSecret = env.ACCESS_TOKEN_SECRET;
    env.ACCESS_TOKEN_SECRET = "test-secret-with-at-least-32-characters";
    const user = {
        id: "9c93e1be-cc99-4f7a-8e33-f0c43d7d0b5b",
        email: "test@example.com",
        password: await bcrypt.hash("correct-password", 4),
    };
    const sessionId = "1c3e48d0-77f1-4f0e-9ef0-f3c9f8c7d36f";
    let sessionCreateArgs;

    try {
        await withPrismaStubs([
            [prisma.user, "findUnique", async () => user],
            [prisma.authSession, "deleteMany", async () => ({ count: 0 })],
            [prisma.authSession, "create", async (args) => {
                sessionCreateArgs = args;
                return {
                    id: sessionId,
                    expiresAt: args.data.expiresAt,
                };
            }],
        ], async () => {
            const result = await loginUser("test@example.com", "correct-password");
            const decoded = jwt.verify(result.accessToken, env.ACCESS_TOKEN_SECRET, {
                algorithms: ["HS256"],
                issuer: "task-manager-api",
                audience: "task-manager-client",
            });

            assert.equal(decoded.sid, sessionId);
            assert.equal(decoded.id, user.id);
            assert.equal(result.user, user);
            assert.equal(
                hashRefreshToken(result.refreshToken),
                sessionCreateArgs.data.refreshTokens.create.tokenHash,
            );
            assert.notEqual(
                result.refreshToken,
                sessionCreateArgs.data.refreshTokens.create.tokenHash,
            );
            assert.equal(sessionCreateArgs.data.userId, user.id);
        });
    } finally {
        env.ACCESS_TOKEN_SECRET = originalSecret;
    }
});

test("refresh rotates the token and creates an access token for the existing session", async () => {
    const originalSecret = env.ACCESS_TOKEN_SECRET;
    env.ACCESS_TOKEN_SECRET = "test-secret-with-at-least-32-characters";
    const rawRefreshToken = "presented-refresh-token";
    const session = {
        id: "1c3e48d0-77f1-4f0e-9ef0-f3c9f8c7d36f",
        userId: "9c93e1be-cc99-4f7a-8e33-f0c43d7d0b5b",
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        user: { email: "test@example.com" },
    };
    const storedToken = {
        id: "a0b7e5d7-b98a-456a-8f92-72db35bc0b33",
        expiresAt: session.expiresAt,
        consumedAt: null,
        revokedAt: null,
        session,
    };
    let createdToken;
    const transaction = {
        authSession: {
            findFirst: async () => session,
            updateMany: async () => ({ count: 1 }),
        },
        refreshToken: {
            updateMany: async () => ({ count: 1 }),
            create: async ({ data }) => {
                createdToken = data;
                return data;
            },
        },
    };

    try {
        await withPrismaStubs([
            [prisma.refreshToken, "findUnique", async ({ where }) => {
                assert.equal(where.tokenHash, hashRefreshToken(rawRefreshToken));
                return storedToken;
            }],
            [prisma, "$transaction", async (callback) => callback(transaction)],
        ], async () => {
            const result = await refreshUserSession(rawRefreshToken);
            const decoded = jwt.verify(result.accessToken, env.ACCESS_TOKEN_SECRET, {
                algorithms: ["HS256"],
                issuer: "task-manager-api",
                audience: "task-manager-client",
            });

            assert.equal(decoded.sid, session.id);
            assert.equal(decoded.id, session.userId);
            assert.equal(decoded.email, session.user.email);
            assert.equal(
                createdToken.tokenHash,
                hashRefreshToken(result.refreshToken),
            );
            assert.equal(createdToken.expiresAt, session.expiresAt);
        });
    } finally {
        env.ACCESS_TOKEN_SECRET = originalSecret;
    }
});

test("reusing a consumed refresh token revokes its active session", async () => {
    const originalSecret = env.ACCESS_TOKEN_SECRET;
    env.ACCESS_TOKEN_SECRET = "test-secret-with-at-least-32-characters";
    const now = new Date();
    const session = {
        id: "1c3e48d0-77f1-4f0e-9ef0-f3c9f8c7d36f",
        userId: "9c93e1be-cc99-4f7a-8e33-f0c43d7d0b5b",
        expiresAt: new Date(now.getTime() + 60_000),
        revokedAt: null,
        user: { email: "test@example.com" },
    };
    let revocationArgs;
    const transaction = {
        authSession: {
            findFirst: async () => ({ id: session.id }),
            updateMany: async ({ data }) => {
                revocationArgs = data;
                return { count: 1 };
            },
        },
        refreshToken: {
            updateMany: async () => ({ count: 1 }),
        },
    };

    try {
        await withPrismaStubs([
            [prisma.refreshToken, "findUnique", async () => ({
                id: "a0b7e5d7-b98a-456a-8f92-72db35bc0b33",
                expiresAt: session.expiresAt,
                consumedAt: new Date(now.getTime() - 1_000),
                revokedAt: null,
                session,
            })],
            [prisma, "$transaction", async (callback) => callback(transaction)],
        ], async () => {
            await assert.rejects(
                refreshUserSession("replayed-refresh-token"),
                (error) => {
                    assert.equal(error instanceof AppError, true);
                    assert.equal(error.statusCode, 401);
                    return true;
                },
            );
        });
    } finally {
        env.ACCESS_TOKEN_SECRET = originalSecret;
    }

    assert.equal(revocationArgs.revokeReason, "REFRESH_TOKEN_REUSE");
});

test("access authentication requires a valid, active session claim", async () => {
    const originalSecret = env.ACCESS_TOKEN_SECRET;
    env.ACCESS_TOKEN_SECRET = "test-secret-with-at-least-32-characters";
    const claims = {
        id: "9c93e1be-cc99-4f7a-8e33-f0c43d7d0b5b",
        email: "test@example.com",
        sid: "1c3e48d0-77f1-4f0e-9ef0-f3c9f8c7d36f",
    };
    const accessToken = generateAccessToken(claims);
    let sessionQuery;

    try {
        await withPrismaStubs([
            [prisma.authSession, "findFirst", async (args) => {
                sessionQuery = args;
                return { id: claims.sid, user: { role: "USER" } };
            }],
        ], async () => {
            const req = {
                headers: { authorization: `Bearer ${accessToken}` },
            };
            let forwardedError;

            await authenticate(req, {}, (error) => {
                forwardedError = error;
            });

            assert.equal(forwardedError, undefined);
            assert.deepEqual(req.user, {
                id: claims.id,
                email: claims.email,
                sessionId: claims.sid,
                role: "USER",
            });
            assert.equal(sessionQuery.where.id, claims.sid);
            assert.equal(sessionQuery.where.userId, claims.id);

            prisma.authSession.findFirst = async () => null;
            let rejectedError;
            await authenticate(req, {}, (error) => {
                rejectedError = error;
            });
            assert.equal(rejectedError.statusCode, 401);
        });
    } finally {
        env.ACCESS_TOKEN_SECRET = originalSecret;
    }
});

test("refresh cookies are HTTP-only, production-secure, and cleared with matching scope", () => {
    const originalNodeEnv = env.NODE_ENV;
    const originalSameSite = env.COOKIE_SAME_SITE;
    env.NODE_ENV = "production";
    env.COOKIE_SAME_SITE = "lax";
    let setCookie;
    let clearedCookie;
    const response = {
        cookie: (...args) => {
            setCookie = args;
        },
        clearCookie: (...args) => {
            clearedCookie = args;
        },
    };

    try {
        const expiresAt = new Date(Date.now() + 60_000);
        setRefreshTokenCookie(response, "opaque-refresh-token", expiresAt);
        clearRefreshTokenCookie(response);
    } finally {
        env.NODE_ENV = originalNodeEnv;
        env.COOKIE_SAME_SITE = originalSameSite;
    }

    assert.equal(setCookie[0], REFRESH_TOKEN_COOKIE_NAME);
    assert.equal(setCookie[1], "opaque-refresh-token");
    assert.equal(setCookie[2].httpOnly, true);
    assert.equal(setCookie[2].secure, true);
    assert.equal(setCookie[2].sameSite, "lax");
    assert.equal(setCookie[2].path, "/api/users");
    assert.equal(setCookie[2].expires.getTime() > Date.now(), true);
    assert.deepEqual(clearedCookie, [
        REFRESH_TOKEN_COOKIE_NAME,
        {
            httpOnly: true,
            secure: true,
            sameSite: "lax",
            path: "/api/users",
        },
    ]);
});

test("cookie-authenticated requests require the configured frontend origin", () => {
    let forwardedError;
    let nextCalls = 0;
    const trustedRequest = {
        get: () => env.CLIENT_ORIGIN,
    };

    requireTrustedOrigin(trustedRequest, {}, (error) => {
        forwardedError = error;
        nextCalls += 1;
    });

    assert.equal(forwardedError, undefined);
    assert.equal(nextCalls, 1);

    requireTrustedOrigin(
        { get: () => "https://untrusted.example" },
        {},
        (error) => {
            forwardedError = error;
        },
    );

    assert.equal(forwardedError.statusCode, 403);
});
