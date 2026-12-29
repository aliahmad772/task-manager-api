import test from "node:test";
import assert from "node:assert/strict";

import { prisma } from "../src/config/prisma.js";
import * as taskRepository from "../src/repositories/task.repository.js";
import {
    deleteTask as deleteTaskService,
    updateTask as updateTaskService,
} from "../src/services/task.service.js";

const taskFields = [
    "id",
    "title",
    "description",
    "status",
    "priority",
    "due",
    "createdAt",
    "version",
];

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

test("getAllTasks selects only response fields and filters by owner", async () => {
    let findManyArgs;

    await withPrismaStubs([
        [prisma.task, "findMany", async (args) => {
            findManyArgs = args;
            return [];
        }],
        [prisma.task, "count", async () => 0],
        [prisma, "$transaction", async (operations) => Promise.all(operations)],
    ], async () => {
        await taskRepository.getAllTasks("owner-id", {
            page: 1,
            limit: 10,
            sortBy: "createdAt",
            sortOrder: "desc",
        });
    });

    assert.deepEqual(Object.keys(findManyArgs.select).sort(), [...taskFields].sort());
    assert.equal(findManyArgs.where.userId, "owner-id");
});

test("findTaskByIdAndUserId selects a safe nested owner and enforces ownership", async () => {
    let queryArgs;

    await withPrismaStubs([
        [prisma.task, "findFirst", async (args) => {
            queryArgs = args;
            return null;
        }],
    ], async () => {
        await taskRepository.findTaskByIdAndUserId("task-id", "owner-id");
    });

    assert.deepEqual(queryArgs.where, { id: "task-id", userId: "owner-id" });
    assert.deepEqual(queryArgs.select.user.select, { id: true, email: true });
    assert.deepEqual(
        Object.keys(queryArgs.select).filter((field) => field !== "user").sort(),
        [...taskFields].sort(),
    );
    assert.equal("password" in queryArgs.select.user.select, false);
});

test("createTask selects response fields and updateTask applies version matching", async () => {
    let createArgs;
    let updateArgs;
    const updatedTask = { id: "task-id", version: 5 };
    const selectedFields = Object.fromEntries(taskFields.map((field) => [field, true]));

    await withPrismaStubs([
        [prisma.task, "create", async (args) => {
            createArgs = args;
            return {};
        }],
        [prisma.task, "updateManyAndReturn", async (args) => {
            updateArgs = args;
            return [updatedTask];
        }],
    ], async () => {
        await taskRepository.createTask({ title: "Test", userId: "owner-id" });
        const result = await taskRepository.updateTask(
            "task-id",
            "owner-id",
            4,
            { title: "Updated" },
        );
        assert.deepEqual(result, { status: "updated", task: updatedTask });
    });

    assert.deepEqual(createArgs.select, selectedFields);
    assert.deepEqual(updateArgs.select, selectedFields);
    assert.deepEqual(updateArgs.where, {
        id: "task-id",
        userId: "owner-id",
        version: 4,
    });
    assert.deepEqual(updateArgs.data, {
        title: "Updated",
        version: { increment: 1 },
    });
});

test("updateTask distinguishes stale versions from missing or unowned tasks", async () => {
    let existenceQuery;
    let existingTask = { id: "task-id" };

    await withPrismaStubs([
        [prisma.task, "updateManyAndReturn", async () => []],
        [prisma.task, "findFirst", async (args) => {
            existenceQuery = args;
            return existingTask;
        }],
    ], async () => {
        await assert.rejects(
            updateTaskService("task-id", "owner-id", 2, { title: "Updated" }),
            { statusCode: 409, message: /changed/ },
        );

        existingTask = null;
        await assert.rejects(
            updateTaskService("task-id", "owner-id", 2, { title: "Updated" }),
            { statusCode: 404, message: "Task not found" },
        );
    });

    assert.deepEqual(existenceQuery, {
        where: { id: "task-id", userId: "owner-id" },
        select: { id: true },
    });
});

test("deleteTask returns only a count for the owned task", async () => {
    let deleteArgs;

    await withPrismaStubs([
        [prisma.task, "deleteMany", async (args) => {
            deleteArgs = args;
            return { count: 1 };
        }],
    ], async () => {
        const result = await taskRepository.deleteTask("task-id", "owner-id");
        assert.deepEqual(result, { count: 1 });
    });

    assert.deepEqual(deleteArgs.where, { id: "task-id", userId: "owner-id" });
});

test("deleteTask reports a missing owned task", async () => {
    let deleteArgs;

    await withPrismaStubs([
        [prisma.task, "deleteMany", async (args) => {
            deleteArgs = args;
            return { count: 0 };
        }],
    ], async () => {
        await assert.rejects(
            deleteTaskService("task-id", "owner-id"),
            { statusCode: 404, message: "Task not found" },
        );
    });

    assert.deepEqual(deleteArgs.where, { id: "task-id", userId: "owner-id" });
});
