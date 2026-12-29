import { createHash } from "node:crypto";
import { redisClient } from "../config/redis.js";

const TASK_LIST_CACHE_TTL_SECONDS = 60;

const getVersionKey = (userId) => `task-list:version:${userId}`;

const getTaskListCacheKey = (userId, version, options) => {
    const stableOptions = Object.fromEntries(
        Object.entries(options).sort(([left], [right]) => (
            left < right ? -1 : left > right ? 1 : 0
        )),
    );
    const optionsHash = createHash("sha256")
        .update(JSON.stringify(stableOptions))
        .digest("hex");

    return `task-list:v1:${userId}:${version}:${optionsHash}`;
};

const getErrorCode = (error) => error?.code || error?.name || "unknown";

const parseCachedTaskList = (value) => {
    const parsed = JSON.parse(value);
    if (!parsed || !Array.isArray(parsed.tasks) || !Number.isInteger(parsed.total)) {
        throw new TypeError("Invalid cached task-list data");
    }

    return {
        ...parsed,
        tasks: parsed.tasks.map((task) => ({
            ...task,
            createdAt: new Date(task.createdAt),
            due: task.due == null ? task.due : new Date(task.due),
        })),
    };
};

export const getCachedTaskList = async (userId, options, loadFromDatabase) => {
    let version;
    try {
        version = await redisClient.get(getVersionKey(userId)) || "0";
    } catch (error) {
        console.warn(
            `Redis task-list cache lookup failed (${getErrorCode(error)}); using PostgreSQL`,
        );
        return loadFromDatabase();
    }

    const cacheKey = getTaskListCacheKey(userId, version, options);
    let cached;
    try {
        cached = await redisClient.get(cacheKey);
    } catch (error) {
        console.warn(
            `Redis task-list cache lookup failed (${getErrorCode(error)}); using PostgreSQL`,
        );
        return loadFromDatabase();
    }

    if (cached !== null && cached !== undefined) {
        try {
            return parseCachedTaskList(cached);
        } catch (error) {
            console.warn(
                `Redis task-list cache entry was invalid (${getErrorCode(error)}); refreshing from PostgreSQL`,
            );
            try {
                await redisClient.del(cacheKey);
            } catch (deleteError) {
                console.warn(
                    `Redis task-list cache cleanup failed (${getErrorCode(deleteError)})`,
                );
            }
        }
    }

    const result = await loadFromDatabase();
    try {
        await redisClient.set(
            cacheKey,
            JSON.stringify(result),
            { EX: TASK_LIST_CACHE_TTL_SECONDS },
        );
    } catch (error) {
        console.warn(
            `Redis task-list cache write failed (${getErrorCode(error)}); serving PostgreSQL result`,
        );
    }
    return result;
};

export const invalidateTaskListCache = async (userId) => {
    try {
        await redisClient.incr(getVersionKey(userId));
    } catch (error) {
        console.warn(
            `Redis task-list cache invalidation failed (${getErrorCode(error)}); entries may remain until expiry`,
        );
    }
};
