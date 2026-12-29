import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { findActiveAuthSession } from "../repositories/user.repository.js";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const authenticate = async (req, res, next) => {
    if (!env.ACCESS_TOKEN_SECRET) {
        return next(new AppError("Authentication is not configured", 500));
    }

    const authHeader = req.headers.authorization;
    const bearerMatch = authHeader?.match(/^Bearer ([^\s]+)$/);
    if (!bearerMatch) {
        return next(new AppError("Unauthorized", 401));
    }

    try {
        const decoded = jwt.verify(bearerMatch[1], env.ACCESS_TOKEN_SECRET, {
            algorithms: ["HS256"],
            issuer: "task-manager-api",
            audience: "task-manager-client",
        });

        if (
            typeof decoded !== "object" ||
            typeof decoded.id !== "string" ||
            !uuidPattern.test(decoded.id) ||
            typeof decoded.email !== "string" ||
            typeof decoded.sid !== "string" ||
            !uuidPattern.test(decoded.sid)
        ) {
            return next(new AppError("Unauthorized", 401));
        }

        const session = await findActiveAuthSession(
            decoded.sid,
            decoded.id,
            new Date(),
        );

        if (!session) {
            return next(new AppError("Unauthorized", 401));
        }

        req.user = {
            id: decoded.id,
            email: decoded.email,
            sessionId: decoded.sid,
            role: session.user.role,
        };
        next();
    } catch (error) {
        if (error instanceof jwt.JsonWebTokenError) {
            return next(new AppError("Unauthorized", 401));
        }
        next(error);
    }
};