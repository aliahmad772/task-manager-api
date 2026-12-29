import { createClient } from "redis";
import { env } from "./env.js";

export const redisClient = createClient({
    url: env.REDIS_URL,
    disableOfflineQueue: true,
    socket: {
        connectTimeout: 5000,
        reconnectStrategy: (retries) => (
            retries >= 5 ? false : Math.min((retries + 1) * 200, 1000)
        ),
    },
});

redisClient.on("error", (err) => {
    console.error(
        `Redis Client Error (${err.code || err.name || "unknown"})`,
    );
});

export const connectRedis = async () => {
    await redisClient.connect();
    console.log("Connected to Redis");
};

export default redisClient;