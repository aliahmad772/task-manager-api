import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { AppError } from "./AppError.js";

export const generateAccessToken = (payload) => {
    if (!env.ACCESS_TOKEN_SECRET) {
        throw new AppError("Authentication is not configured", 500);
    }

    return jwt.sign(payload, env.ACCESS_TOKEN_SECRET, {
        expiresIn: "15m",
        algorithm: "HS256",
        issuer: "task-manager-api",
        audience: "task-manager-client",
    });
};
