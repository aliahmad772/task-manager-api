import test from "node:test";
import assert from "node:assert/strict";

import { registerUser } from "../src/controllers/user.controller.js";
import { prisma } from "../src/config/prisma.js";
import { requireRole } from "../src/middleware/requireRole.middleware.js";
import * as userRepository from "../src/repositories/user.repository.js";
import { changeUserRole, createUser } from "../src/services/user.service.js";
import { AppError } from "../src/utils/AppError.js";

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

test("requireRole allows only authenticated users with an allowed role", () => {
    const authorizeAdmin = requireRole("ADMIN");
    let forwardedError;
    let nextCalls = 0;

    authorizeAdmin({}, {}, (error) => {
        forwardedError = error;
    });
    assert.equal(forwardedError.statusCode, 401);

    forwardedError = undefined;
    authorizeAdmin({ user: { role: "USER" } }, {}, (error) => {
        forwardedError = error;
    });
    assert.equal(forwardedError.statusCode, 403);

    authorizeAdmin({ user: { role: "ADMIN" } }, {}, (error) => {
        forwardedError = error;
        nextCalls += 1;
    });
    assert.equal(forwardedError, undefined);
    assert.equal(nextCalls, 1);
});

test("public registration rejects attempts to submit a role", async () => {
    let forwardedError;

    await registerUser({
        body: {
            name: "New User",
            email: "new-user@example.com",
            password: "password",
            role: "ADMIN",
        },
    }, {}, (error) => {
        forwardedError = error;
    });

    assert.equal(forwardedError instanceof AppError, true);
    assert.equal(forwardedError.statusCode, 400);
    assert.match(forwardedError.message, /role|Unrecognized key/i);
});

test("user creation enforces USER even when called with a role value", async () => {
    let createArgs;

    await withPrismaStubs([
        [prisma.user, "findUnique", async () => null],
        [prisma.user, "create", async ({ data }) => {
            createArgs = data;
            return data;
        }],
    ], async () => {
        const user = await createUser({
            name: "New User",
            email: "new-user@example.com",
            password: "password",
            role: "ADMIN",
        });

        assert.equal(user.role, "USER");
    });

    assert.equal(createArgs.role, "USER");
    assert.equal("tasks" in createArgs, false);
});

test("role changes use serializable transactions and protect the last administrator", async () => {
    let transactionOptions;
    let updateCalled = false;
    const transaction = {
        user: {
            findUnique: async () => ({
                id: "1c3e48d0-77f1-4f0e-9ef0-f3c9f8c7d36f",
                role: "ADMIN",
            }),
            count: async () => 1,
            update: async () => {
                updateCalled = true;
                return {};
            },
        },
    };

    await withPrismaStubs([
        [prisma, "$transaction", async (callback, options) => {
            transactionOptions = options;
            return callback(transaction);
        }],
    ], async () => {
        const result = await userRepository.updateUserRole(
            "1c3e48d0-77f1-4f0e-9ef0-f3c9f8c7d36f",
            "USER",
        );

        assert.deepEqual(result, { status: "last_admin" });
    });

    assert.equal(transactionOptions.isolationLevel, "Serializable");
    assert.equal(updateCalled, false);
});

test("administrators cannot demote their own account", async () => {
    await assert.rejects(
        changeUserRole(
            "1c3e48d0-77f1-4f0e-9ef0-f3c9f8c7d36f",
            "1c3e48d0-77f1-4f0e-9ef0-f3c9f8c7d36f",
            "USER",
        ),
        {
            statusCode: 409,
            message: "Administrators cannot change their own role",
        },
    );
});
