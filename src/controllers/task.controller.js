import * as taskService from "../services/task.service.js";
import { z } from "zod";
import { AppError } from "../utils/AppError.js";

const taskFields = {
    title: z.string().trim().min(1),
    description: z.string().nullable().optional(),
    status: z.enum(["TODO", "In_Progress", "Completed"]).optional(),
    priority: z.enum(["High", "Medium", "Low"]).optional(),
    due: z.union([
        z.string().datetime({ offset: true }).transform((value) => new Date(value)),
        z.null(),
    ]).optional(),
};

const createTaskSchema = z.object(taskFields).strict();

const updateTaskSchema = z.object(taskFields).partial().extend({
    version: z.number().int().nonnegative(),
}).strict().refine(
    ({ version, ...taskData }) => Object.keys(taskData).length > 0,
    { message: "At least one task field is required" },
);
const taskIdSchema = z.string().uuid();

const taskListQuerySchema = z.object({
    search: z.string().trim().max(100).optional(),
    status: z.enum(["TODO", "In_Progress", "Completed"]).optional(),
    priority: z.enum(["High", "Medium", "Low"]).optional(),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(10),
    sortBy: z.enum(["createdAt", "updatedAt", "title", "status", "priority", "due"]).default("createdAt"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
}).strict();

const parseInput = (schema, value, label) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
        const details = parsed.error.issues
            .map((issue) => `${issue.path.join(".") || label}: ${issue.message}`)
            .join(", ");
        throw new AppError(`Invalid ${label}: ${details}`, 400);
    }
    return parsed.data;
};

export const createTask = async (req, res, next) => {
    try {
        const taskData = parseInput(createTaskSchema, req.body, "task data");
        const task = await taskService.createTask(taskData, req.user.id);
        res.status(201).json({
            success: true,
            message: "Task created successfully",
            data: task,
        });
    } catch (error) {
        next(error);
    }
};

export const getAllTasks = async (req, res, next) => {
    try {
        const query = parseInput(taskListQuerySchema, req.query, "query parameters");

        const { tasks, total } = await taskService.getAllTasks(req.user.id, {
            ...query,
            search: query.search || undefined,
        });
        
        res.status(200).json({
            success: true,
            message: "Tasks retrieved successfully",
            data: tasks,
            pagination: {
                page: query.page,
                limit: query.limit,
                total,
                totalPages: Math.ceil(total / query.limit),
            },
        });
    } catch (error) {
        next(error);
    }
};

export const getTaskById = async (req, res, next) => {
    try {
        const id = parseInput(taskIdSchema, req.params.id, "task id");
        const task = await taskService.getTaskById(id, req.user.id);
        res.status(200).json({
            success: true,
            message: "Task retrieved successfully",
            data: task,
        });
    } catch (error) {
        next(error);
    }
};

export const updateTask = async (req, res, next) => {
    try {
        const id = parseInput(taskIdSchema, req.params.id, "task id");
        const { version, ...taskData } = parseInput(updateTaskSchema, req.body, "task data");
        const task = await taskService.updateTask(id, req.user.id, version, taskData);
        res.status(200).json({
            success: true,
            message: "Task updated successfully",
            data: task,
        });
    } catch (error) {
        next(error);
    }
};

export const deleteTask = async (req, res, next) => {
    try {
        const id = parseInput(taskIdSchema, req.params.id, "task id");
        await taskService.deleteTask(id, req.user.id);
        res.status(200).json({
            success: true,
            message: "Task deleted successfully",
        });
    } catch (error) {
        next(error);
    }
};
