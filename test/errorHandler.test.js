import test from "node:test";
import assert from "node:assert/strict";

import { errorHandler } from "../src/middleware/errorHandler.js";
import { AppError } from "../src/utils/AppError.js";

const handleError = (error) => {
    const response = {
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
    };

    errorHandler(error, {}, response, () => {});
    return response;
};

test("errorHandler returns operational AppError details", () => {
    const response = handleError(new AppError("Task not found", 404));

    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.body, {
        success: false,
        message: "Task not found",
    });
});

test("errorHandler maps Prisma unique constraint errors to 409", () => {
    const response = handleError({
        name: "PrismaClientKnownRequestError",
        code: "P2002",
    });

    assert.equal(response.statusCode, 409);
    assert.equal(response.body.message, "A record with this value already exists.");
});

test("errorHandler maps Prisma missing-record errors to 404", () => {
    const response = handleError({
        name: "PrismaClientKnownRequestError",
        code: "P2025",
    });

    assert.equal(response.statusCode, 404);
    assert.equal(response.body.message, "Record not found.");
});

test("errorHandler converts malformed JSON errors to 400", () => {
    const response = handleError({
        type: "entity.parse.failed",
        status: 400,
        message: "Raw parser details",
    });

    assert.equal(response.statusCode, 400);
    assert.equal(response.body.message, "Invalid JSON request body.");
});

test("errorHandler hides unexpected error details and logs the error", () => {
    const originalConsoleError = console.error;
    let loggedError;
    console.error = (...args) => {
        loggedError = args[1];
    };

    try {
        const error = new Error("Sensitive internal detail");
        const response = handleError(error);

        assert.equal(response.statusCode, 500);
        assert.equal(response.body.message, "Internal Server Error");
        assert.equal(loggedError, error);
    } finally {
        console.error = originalConsoleError;
    }
});

test("errorHandler delegates when response headers were already sent", () => {
    const error = new Error("Late error");
    let forwardedError;
    const response = { headersSent: true };

    errorHandler(error, {}, response, (nextError) => {
        forwardedError = nextError;
    });

    assert.equal(forwardedError, error);
});
