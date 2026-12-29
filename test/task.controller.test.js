import test from "node:test";
import assert from "node:assert/strict";

import {
    createTask,
    getAllTasks,
    updateTask,
} from "../src/controllers/task.controller.js";

test("createTask rejects an empty body with a 400 AppError", async () => {
    let forwardedError;

    await createTask({ body: {} }, {}, (error) => {
        forwardedError = error;
    });

    assert.equal(forwardedError.statusCode, 400);
    assert.match(forwardedError.message, /title/);
    assert.doesNotMatch(forwardedError.message, /userId/);
});

test("getAllTasks rejects an invalid page with a 400 AppError", async () => {
    let forwardedError;

    await getAllTasks(
        { query: { page: "0" }, user: { id: "user-id" } },
        {},
        (error) => {
            forwardedError = error;
        }
    );

    assert.equal(forwardedError.statusCode, 400);
    assert.match(forwardedError.message, /page/);
});

test("getAllTasks rejects unsupported sort fields with a 400 AppError", async () => {
    let forwardedError;

    await getAllTasks(
        { query: { sortBy: "password" }, user: { id: "user-id" } },
        {},
        (error) => {
            forwardedError = error;
        }
    );

    assert.equal(forwardedError.statusCode, 400);
    assert.match(forwardedError.message, /sortBy/);
});

test("updateTask requires a non-negative version", async () => {
    let forwardedError;

    await updateTask(
        {
            params: { id: "00000000-0000-4000-8000-000000000001" },
            body: { title: "Updated task" },
            user: { id: "owner-id" },
        },
        {},
        (error) => {
            forwardedError = error;
        },
    );

    assert.equal(forwardedError.statusCode, 400);
    assert.match(forwardedError.message, /version/);
});
