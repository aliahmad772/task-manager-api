import { rateLimit } from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import { redisClient } from "../config/redis.js";

const createRedisStore = (prefix) => new RedisStore({
    sendCommand: (...args) => redisClient.sendCommand(args),
    prefix,
});

export const generalRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    limit: 100,
    store: createRedisStore("rate-limit:general:"),
    passOnStoreError: false,

    standardHeaders: "draft-8",
    legacyHeaders: false,

    message: {
        success: false,
        message: "Too many requests. Please try again later.",
    },

});

export const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,

    limit: 5,
    store: createRedisStore("rate-limit:login:"),
    passOnStoreError: false,

    standardHeaders: "draft-8",
    legacyHeaders: false,

    message: {
        success: false,
        message: "Too many login attempts. Please try again later.",
    },

    skipSuccessfulRequests: true,
});

export const refreshLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    store: createRedisStore("rate-limit:refresh:"),
    passOnStoreError: false,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many refresh attempts. Please try again later.",
    },
    skipSuccessfulRequests: true,
});