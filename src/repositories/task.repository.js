import { prisma } from "../config/prisma.js";

const taskResponseSelect = {
    id: true,
    title: true,
    description: true,
    status: true,
    priority: true,
    due: true,
    createdAt: true,
    version: true,
};

const taskWithOwnerSelect = {
    ...taskResponseSelect,
    user: {
        select: {
            id: true,
            email: true,
        },
    },
};

export const createTask = async (taskData) => {
    return await prisma.task.create({
        data: taskData,
        select: taskResponseSelect,
    });
};

export const getAllTasks = async (userId, options) => {
    const {
        search,
        status,
        priority,
        page,
        limit,
        sortBy,
        sortOrder,
    } = options;

    const where = {
        userId,
        ...(status && { status }),
        ...(priority && { priority }),
        ...(search && {
            OR: [
                { title: { contains: search, mode: "insensitive" } },
                { description: { contains: search, mode: "insensitive" } },
            ],
        }),
    };

    const [tasks, total] = await prisma.$transaction([
        prisma.task.findMany({
            where,
            select: taskResponseSelect,
            orderBy: [{ [sortBy]: sortOrder }, { id: "asc" }],
            skip: (page - 1) * limit,
            take: limit,
        }),
        prisma.task.count({ where }),
    ]);

    return { tasks, total };
};

export const findTaskByIdAndUserId = async (taskId, userId) => {
    return await prisma.task.findFirst({
        where: { id: taskId, userId },
        select: taskWithOwnerSelect,
    });
};

export const updateTask = async (taskId, userId, expectedVersion, taskData) => {
    const [task] = await prisma.task.updateManyAndReturn({
        where: { id: taskId, userId, version: expectedVersion },
        data: {
            ...taskData,
            version: { increment: 1 },
        },
        select: taskResponseSelect,
    });

    if (task) {
        return { status: "updated", task };
    }

    const existingTask = await prisma.task.findFirst({
        where: { id: taskId, userId },
        select: { id: true },
    });

    return existingTask ? { status: "conflict" } : { status: "not_found" };
};

export const deleteTask = async (taskId, userId) => {
    return await prisma.task.deleteMany({
        where: { id: taskId, userId },
    });
};
