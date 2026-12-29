import test from "node:test";
import assert from "node:assert/strict";

import { prisma } from "../src/config/prisma.js";
import { redisClient } from "../src/config/redis.js";
import { updateTask } from "../src/controllers/task.controller.js";
import { errorHandler } from "../src/middleware/errorHandler.js";

const taskId = "00000000-0000-4000-8000-000000000001";
const ownerId = "00000000-0000-4000-8000-000000000002";
const otherUserId = "00000000-0000-4000-8000-000000000003";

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

const makeResponse = () => ({
    statusCode: undefined,
    body: undefined,
    status(statusCode) {
        this.statusCode = statusCode;
        return this;
    },
    json(body) {
        this.body = body;
        return this;
    },
});

const sendUpdate = async (userId, version) => {
    const response = makeResponse();
    const originalIncrement = redisClient.incr;
    redisClient.incr = async () => 1;

    try {
        await updateTask(
            {
                params: { id: taskId },
                body: { title: "Updated task", version },
                user: { id: userId },
            },
            response,
            (error) => errorHandler(error, {}, response, () => {}),
        );
    } finally {
        redisClient.incr = originalIncrement;
    }

    return response;
};

test("optimistic locking accepts the current version and returns 200", async () => {
    const updatedTask = { id: taskId, title: "Updated task", version: 1 };

    await withPrismaStubs([
        [prisma.task, "updateManyAndReturn", async (args) => {
            assert.deepEqual(args.where, { id: taskId, userId: ownerId, version: 0 });
            assert.deepEqual(args.data.version, { increment: 1 });
            return [updatedTask];
        }],
    ], async () => {
        const response = await sendUpdate(ownerId, 0);

        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.body.data, updatedTask);
    });
});

test("optimistic locking rejects a stale version with 409", async () => {
    await withPrismaStubs([
        [prisma.task, "updateManyAndReturn", async (args) => {
            assert.deepEqual(args.where, { id: taskId, userId: ownerId, version: 0 });
            return [];
        }],
        [prisma.task, "findFirst", async (args) => {
            assert.deepEqual(args.where, { id: taskId, userId: ownerId });
            return { id: taskId };
        }],
    ], async () => {
        const response = await sendUpdate(ownerId, 0);

        assert.equal(response.statusCode, 409);
        assert.match(response.body.message, /changed since you retrieved it/);
    });
});

test("optimistic locking returns 404 for another user's task", async () => {
    await withPrismaStubs([
        [prisma.task, "updateManyAndReturn", async (args) => {
            assert.deepEqual(args.where, { id: taskId, userId: otherUserId, version: 0 });
            return [];
        }],
        [prisma.task, "findFirst", async (args) => {
            assert.deepEqual(args.where, { id: taskId, userId: otherUserId });
            return null;
        }],
    ], async () => {
        const response = await sendUpdate(otherUserId, 0);

        assert.equal(response.statusCode, 404);
        assert.equal(response.body.message, "Task not found");
    });
});
