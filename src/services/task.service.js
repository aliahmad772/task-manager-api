import * as taskRepository from "../repositories/task.repository.js";
import { AppError } from "../utils/AppError.js";
import {
    getCachedTaskList,
    invalidateTaskListCache,
} from "../cache/taskListCache.js";

export const createTask = async (taskData, userId) => {
    const task = await taskRepository.createTask({
        ...taskData,
        userId,
    });
    await invalidateTaskListCache(userId);
    return task;
};

export const getAllTasks = async (userId, options) => {
    return getCachedTaskList(
        userId,
        options,
        () => taskRepository.getAllTasks(userId, options),
    );
};

export const getTaskById = async (taskId, userId) => {
    const task = await taskRepository.findTaskByIdAndUserId(taskId, userId);
    if (!task) {
        throw new AppError("Task not found", 404);
    }
    return task;
};

export const updateTask = async (taskId, userId, expectedVersion, taskData) => {
    const result = await taskRepository.updateTask(
        taskId,
        userId,
        expectedVersion,
        taskData,
    );

    if (result.status === "not_found") {
        throw new AppError("Task not found", 404);
    }

    if (result.status === "conflict") {
        throw new AppError(
            "Task has changed since you retrieved it. Fetch the latest version and retry.",
            409,
        );
    }

    await invalidateTaskListCache(userId);
    return result.task;
};

export const deleteTask = async (taskId, userId) => {
    const result = await taskRepository.deleteTask(taskId, userId);
    if (result.count === 0) {
        throw new AppError("Task not found", 404);
    }
    await invalidateTaskListCache(userId);
};
