import { z } from "zod";
import * as userService from "../services/user.service.js";
import { AppError } from "../utils/AppError.js";

const userIdSchema = z.string().uuid();
const roleUpdateSchema = z.object({
    role: z.enum(["ADMIN", "USER"]),
}).strict();
const listUsersQuerySchema = z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(10),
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

export const listUsers = async (req, res, next) => {
    try {
        const pagination = parseInput(
            listUsersQuerySchema,
            req.query,
            "query parameters",
        );
        const { users, total } = await userService.listUsers(pagination);

        res.status(200).json({
            success: true,
            message: "Users retrieved successfully",
            data: users,
            pagination: {
                page: pagination.page,
                limit: pagination.limit,
                total,
                totalPages: Math.ceil(total / pagination.limit),
            },
        });
    } catch (error) {
        next(error);
    }
};

export const updateUserRole = async (req, res, next) => {
    try {
        const userId = parseInput(userIdSchema, req.params.id, "user ID");
        const { role } = parseInput(
            roleUpdateSchema,
            req.body,
            "role update",
        );
        const user = await userService.changeUserRole(
            req.user.id,
            userId,
            role,
        );

        res.status(200).json({
            success: true,
            message: "User role updated successfully",
            data: user,
        });
    } catch (error) {
        next(error);
    }
};
