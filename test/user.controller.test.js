import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { LoginUser } from "../src/controllers/user.controller.js";
import { env } from "../src/config/env.js";
import { getUserById } from "../src/services/user.service.js";
import { AppError } from "../src/utils/AppError.js";
import { generateAccessToken } from "../src/utils/jwt.js";

test("getUserById prevents access to another authenticated user's profile", async () => {
    await assert.rejects(
        getUserById(
            "9c93e1be-cc99-4f7a-8e33-f0c43d7d0b5b",
            "6a6f3a3e-2c41-4e30-8bbd-2fe8e31a5bc1"
        ),
        (error) => {
            assert.equal(error instanceof AppError, true);
            assert.equal(error.statusCode, 404);
            assert.equal(error.message, "User not found");
            return true;
        }
    );
});

test("LoginUser rejects an invalid email with a 400 AppError", async () => {
    let forwardedError;

    await LoginUser(
        { body: { email: "not-an-email", password: "test" } },
        {},
        (error) => {
            forwardedError = error;
        }
    );

    assert.equal(forwardedError.statusCode, 400);
    assert.match(forwardedError.message, /Invalid login data/);
    assert.match(forwardedError.message, /email/);
});

test("LoginUser rejects extra fields with a 400 AppError", async () => {
    let forwardedError;

    await LoginUser(
        {
            body: {
                email: "valid@example.com",
                password: "test",
                extra: "value",
            },
        },
        {},
        (error) => {
            forwardedError = error;
        }
    );

    assert.equal(forwardedError.statusCode, 400);
    assert.match(forwardedError.message, /Unrecognized key|extra/);
});

test("generateAccessToken creates a token with middleware-compatible claims", () => {
    const payload = {
        id: "9c93e1be-cc99-4f7a-8e33-f0c43d7d0b5b",
        email: "test@example.com",
        sid: "1c3e48d0-77f1-4f0e-9ef0-f3c9f8c7d36f",
    };
    const originalSecret = env.ACCESS_TOKEN_SECRET;

    env.ACCESS_TOKEN_SECRET = "test-secret";

    try {
        const token = generateAccessToken(payload);
        const decoded = jwt.verify(token, "test-secret", {
            algorithms: ["HS256"],
            issuer: "task-manager-api",
            audience: "task-manager-client",
        });

        assert.equal(decoded.id, payload.id);
        assert.equal(decoded.email, payload.email);
        assert.equal(decoded.sid, payload.sid);
        assert.ok(decoded.exp > decoded.iat);
        assert.ok(decoded.exp - decoded.iat <= 15 * 60);
    } finally {
        env.ACCESS_TOKEN_SECRET = originalSecret;
    }
});

test("generateAccessToken reports missing authentication configuration", () => {
    const originalSecret = env.ACCESS_TOKEN_SECRET;
    env.ACCESS_TOKEN_SECRET = undefined;

    try {
        assert.throws(
            () => generateAccessToken({ id: "user-id" }),
            { statusCode: 500, message: "Authentication is not configured" },
        );
    } finally {
        env.ACCESS_TOKEN_SECRET = originalSecret;
    }
});

test("AppError is an Error with the provided message and status code", () => {
    const error = new AppError("User not found", 404);

    assert.ok(error instanceof Error);
    assert.ok(error instanceof AppError);
    assert.equal(error.message, "User not found");
    assert.equal(error.statusCode, 404);
});

test("AppError marks the error as operational", () => {
    const error = new AppError("Conflict", 409);

    assert.equal(error.isOperational, true);
});

test("AppError captures a stack trace", () => {
    const error = new AppError("Bad request", 400);

    assert.equal(typeof error.stack, "string");
    assert.ok(error.stack.includes("AppError"));
});
