import test from "node:test";
import assert from "node:assert/strict";

import { redisClient } from "../src/config/redis.js";
import { prisma } from "../src/config/prisma.js";
import {
    getCachedTaskList,
    invalidateTaskListCache,
} from "../src/cache/taskListCache.js";
import {
    createTask,
    deleteTask,
    updateTask,
} from "../src/services/task.service.js";

const withRedisStubs = async (stubs, callback) => {
    const originals = Object.keys(stubs).map((key) => [
        key,
        redisClient[key],
    ]);

    Object.assign(redisClient, stubs);
    try {
        return await callback();
    } finally {
        for (const [key, original] of originals) {
            redisClient[key] = original;
        }
    }
};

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

const createRedisStoreStub = () => {
    const values = new Map();

    return {
        get: async (key) => values.get(key) ?? null,
        set: async (key, value, options) => {
            assert.equal(options.EX, 60);
            values.set(key, value);
            return "OK";
        },
        del: async (key) => Number(values.delete(key)),
        incr: async (key) => {
            const nextValue = Number(values.get(key) || 0) + 1;
            values.set(key, String(nextValue));
            return nextValue;
        },
    };
};

test("task-list cache returns cached results and restores date fields", async () => {
    const redis = createRedisStoreStub();
    const createdAt = new Date("2026-01-02T03:04:05.000Z");
    const due = new Date("2026-02-03T04:05:06.000Z");
    const databaseResult = {
        tasks: [{ id: "task-1", createdAt, due }],
        total: 1,
    };
    let databaseCalls = 0;

    await withRedisStubs(redis, async () => {
        const loadFromDatabase = async () => {
            databaseCalls += 1;
            return databaseResult;
        };
        const firstResult = await getCachedTaskList(
            "user-1",
            { page: 1, limit: 10 },
            loadFromDatabase,
        );
        const secondResult = await getCachedTaskList(
            "user-1",
            { page: 1, limit: 10 },
            loadFromDatabase,
        );

        assert.equal(databaseCalls, 1);
        assert.equal(firstResult, databaseResult);
        assert.equal(secondResult.tasks[0].createdAt instanceof Date, true);
        assert.equal(secondResult.tasks[0].due instanceof Date, true);
        assert.equal(secondResult.tasks[0].createdAt.toISOString(), createdAt.toISOString());
        assert.equal(secondResult.tasks[0].due.toISOString(), due.toISOString());
    });
});

test("task-list cache isolates users and query options", async () => {
    const redis = createRedisStoreStub();
    let databaseCalls = 0;

    await withRedisStubs(redis, async () => {
        const loadFromDatabase = async () => ({
            tasks: [{ id: `result-${++databaseCalls}`, createdAt: new Date(), due: null }],
            total: 1,
        });

        await getCachedTaskList(
            "user-1",
            { page: 1, limit: 10 },
            loadFromDatabase,
        );
        await getCachedTaskList(
            "user-1",
            { page: 2, limit: 10 },
            loadFromDatabase,
        );
        await getCachedTaskList(
            "user-2",
            { page: 1, limit: 10 },
            loadFromDatabase,
        );

        assert.equal(databaseCalls, 3);
    });
});

test("task-list cache invalidation prevents use of earlier cached results", async () => {
    const redis = createRedisStoreStub();
    let databaseCalls = 0;

    await withRedisStubs(redis, async () => {
        const loadFromDatabase = async () => ({
            tasks: [{ id: `task-${++databaseCalls}`, createdAt: new Date(), due: null }],
            total: 1,
        });
        const options = { page: 1, limit: 10 };

        await getCachedTaskList("user-1", options, loadFromDatabase);
        await invalidateTaskListCache("user-1");
        const result = await getCachedTaskList("user-1", options, loadFromDatabase);

        assert.equal(databaseCalls, 2);
        assert.equal(result.tasks[0].id, "task-2");
    });
});

test("task-list cache falls back to PostgreSQL when Redis is unavailable", async () => {
    const originalWarn = console.warn;
    let databaseCalls = 0;
    console.warn = () => {};

    try {
        await withRedisStubs({
            get: async () => {
                throw new Error("Redis unavailable");
            },
        }, async () => {
            const result = await getCachedTaskList(
                "user-1",
                { page: 1, limit: 10 },
                async () => {
                    databaseCalls += 1;
                    return { tasks: [], total: 0 };
                },
            );

            assert.deepEqual(result, { tasks: [], total: 0 });
            assert.equal(databaseCalls, 1);
        });
    } finally {
        console.warn = originalWarn;
    }
});

test("successful task mutations invalidate the owner's task-list cache", async () => {
    const task = { id: "task-1", title: "Test task" };
    let invalidationCalls = 0;

    await withRedisStubs({
        incr: async (key) => {
            assert.equal(key, "task-list:version:user-1");
            invalidationCalls += 1;
            return invalidationCalls;
        },
    }, async () => {
        await withPrismaStubs([
            [prisma.task, "create", async () => task],
            [prisma.task, "updateManyAndReturn", async () => [task]],
            [prisma.task, "deleteMany", async () => ({ count: 1 })],
        ], async () => {
            await createTask({ title: "Test task" }, "user-1");
            await updateTask("task-1", "user-1", 0, { title: "Updated task" });
            await deleteTask("task-1", "user-1");
        });
    });

    assert.equal(invalidationCalls, 3);
});
