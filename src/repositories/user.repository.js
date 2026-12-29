import { prisma } from "../config/prisma.js";

export const createUser = async (userData) => {
    return await prisma.user.create({
        data: userData,
    });
};

export const findUserByEmail = async (email) => {
    return await prisma.user.findUnique({
        where: { email },
    });
};

export const findUserById = async (id) => {
    return await prisma.user.findUnique({
        where: { id },
    });
};

const administrativeUserSelect = {
    id: true,
    name: true,
    email: true,
    role: true,
    createdAt: true,
    updatedAt: true,
};

export const listUsers = async ({ page, limit }) => {
    const [users, total] = await prisma.$transaction([
        prisma.user.findMany({
            select: administrativeUserSelect,
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
            skip: (page - 1) * limit,
            take: limit,
        }),
        prisma.user.count(),
    ]);

    return { users, total };
};

export const updateUserRole = async (userId, role) => {
    return prisma.$transaction(async (transaction) => {
        const user = await transaction.user.findUnique({
            where: { id: userId },
            select: administrativeUserSelect,
        });

        if (!user) {
            return { status: "not_found" };
        }

        if (user.role === role) {
            return { status: "updated", user };
        }

        if (user.role === "ADMIN" && role === "USER") {
            const adminCount = await transaction.user.count({
                where: { role: "ADMIN" },
            });

            if (adminCount <= 1) {
                return { status: "last_admin" };
            }
        }

        const updatedUser = await transaction.user.update({
            where: { id: userId },
            data: { role },
            select: administrativeUserSelect,
        });

        return { status: "updated", user: updatedUser };
    }, {
        isolationLevel: "Serializable",
    });
};

export const createAuthSession = async ({
    userId,
    tokenHash,
    expiresAt,
}) => {
    await prisma.authSession.deleteMany({
        where: { expiresAt: { lte: new Date() } },
    });

    return prisma.authSession.create({
        data: {
            userId,
            expiresAt,
            refreshTokens: {
                create: {
                    tokenHash,
                    expiresAt,
                },
            },
        },
        select: {
            id: true,
            expiresAt: true,
        },
    });
};

export const findRefreshTokenByHash = async (tokenHash) => {
    return prisma.refreshToken.findUnique({
        where: { tokenHash },
        include: {
            session: {
                select: {
                    id: true,
                    userId: true,
                    expiresAt: true,
                    revokedAt: true,
                    user: {
                        select: { email: true },
                    },
                },
            },
        },
    });
};

export const rotateRefreshToken = async ({
    tokenId,
    sessionId,
    tokenHash,
    now,
}) => {
    return prisma.$transaction(async (transaction) => {
        const session = await transaction.authSession.findFirst({
            where: {
                id: sessionId,
                revokedAt: null,
                expiresAt: { gt: now },
            },
            select: {
                id: true,
                expiresAt: true,
            },
        });

        if (!session) {
            return { status: "inactive" };
        }

        const sessionUpdate = await transaction.authSession.updateMany({
            where: {
                id: sessionId,
                revokedAt: null,
                expiresAt: { gt: now },
            },
            data: { lastUsedAt: now },
        });

        if (sessionUpdate.count !== 1) {
            return { status: "inactive" };
        }

        const consumed = await transaction.refreshToken.updateMany({
            where: {
                id: tokenId,
                sessionId,
                consumedAt: null,
                revokedAt: null,
                expiresAt: { gt: now },
            },
            data: { consumedAt: now },
        });

        if (consumed.count !== 1) {
            return { status: "not-rotated" };
        }

        await transaction.refreshToken.create({
            data: {
                sessionId,
                tokenHash,
                expiresAt: session.expiresAt,
            },
        });

        return {
            status: "rotated",
            expiresAt: session.expiresAt,
        };
    });
};

export const findActiveAuthSession = async (sessionId, userId, now) => {
    return prisma.authSession.findFirst({
        where: {
            id: sessionId,
            userId,
            revokedAt: null,
            expiresAt: { gt: now },
        },
        select: {
            id: true,
            user: {
                select: { role: true },
            },
        },
    });
};

export const listActiveAuthSessions = async (userId, now) => {
    return prisma.authSession.findMany({
        where: {
            userId,
            revokedAt: null,
            expiresAt: { gt: now },
        },
        select: {
            id: true,
            createdAt: true,
            lastUsedAt: true,
            expiresAt: true,
        },
        orderBy: { createdAt: "desc" },
    });
};

export const revokeAuthSession = async ({
    sessionId,
    userId,
    now,
    reason,
}) => {
    return prisma.$transaction(async (transaction) => {
        const session = await transaction.authSession.findFirst({
            where: { id: sessionId, userId },
            select: { id: true },
        });

        if (!session) {
            return false;
        }

        await transaction.authSession.updateMany({
            where: {
                id: sessionId,
                revokedAt: null,
            },
            data: {
                revokedAt: now,
                revokeReason: reason,
            },
        });

        await transaction.refreshToken.updateMany({
            where: {
                sessionId,
                revokedAt: null,
            },
            data: { revokedAt: now },
        });

        return true;
    });
};

export const revokeAllAuthSessions = async (userId, now) => {
    return prisma.$transaction(async (transaction) => {
        const sessions = await transaction.authSession.findMany({
            where: {
                userId,
                revokedAt: null,
            },
            select: { id: true },
        });
        const sessionIds = sessions.map(({ id }) => id);

        if (sessionIds.length === 0) {
            return 0;
        }

        await transaction.refreshToken.updateMany({
            where: {
                sessionId: { in: sessionIds },
                revokedAt: null,
            },
            data: { revokedAt: now },
        });

        const revoked = await transaction.authSession.updateMany({
            where: {
                id: { in: sessionIds },
                revokedAt: null,
            },
            data: {
                revokedAt: now,
                revokeReason: "USER_LOGOUT_ALL",
            },
        });

        return revoked.count;
    });
};

