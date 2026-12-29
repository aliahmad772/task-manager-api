const prismaErrorResponses = {
    P2000: { statusCode: 400, message: "A provided value is too long." },
    P2002: { statusCode: 409, message: "A record with this value already exists." },
    P2003: { statusCode: 400, message: "A related record could not be found." },
    P2011: { statusCode: 400, message: "A required value is missing." },
    P2012: { statusCode: 400, message: "A required value is missing." },
    P2024: { statusCode: 503, message: "The database is temporarily unavailable." },
    P2025: { statusCode: 404, message: "Record not found." },
};

const getErrorResponse = (error) => {
    if (error?.type === "entity.parse.failed") {
        return { statusCode: 400, message: "Invalid JSON request body." };
    }

    if (error?.type === "entity.too.large") {
        return { statusCode: 413, message: "Request body is too large." };
    }

    if (typeof error?.code === "string" && prismaErrorResponses[error.code]) {
        return prismaErrorResponses[error.code];
    }

    if (error?.name === "PrismaClientInitializationError") {
        return { statusCode: 503, message: "The database is temporarily unavailable." };
    }

    const statusCode = error?.statusCode ?? error?.status;
    if (Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 600) {
        return {
            statusCode,
            message: statusCode >= 500 ? "Internal Server Error" : error.message,
        };
    }

    return { statusCode: 500, message: "Internal Server Error" };
};

export const errorHandler = (error, req, res, next) => {
    if (res.headersSent) {
        return next(error);
    }

    const { statusCode, message } = getErrorResponse(error);

    if (statusCode >= 500) {
        console.error("Unexpected Error", error);
    }

    res.status(statusCode).json({
        success: false,
        message,
    });
};
