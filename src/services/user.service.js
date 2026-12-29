import * as userRepository from "../repositories/user.repository.js";
import { AppError } from "../utils/AppError.js";
import { generateAccessToken } from "../utils/jwt.js";
import { env } from "../config/env.js";
import { generateRefreshToken, hashRefreshToken } from "../utils/refreshToken.js";
import bcrypt from "bcrypt";

const refreshTokenLifetimeMs = env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

export const createUser = async (userData) => {
    const existingUser = await userRepository.findUserByEmail(userData.email);

    if (existingUser) {
        throw new AppError("User with this email already exists", 409);
    };

    const hashedPassword = await bcrypt.hash(userData.password, 12);

    const user = await userRepository.createUser({
        name: userData.name,
        email: userData.email,
        password: hashedPassword,
        role: "USER",
    });
    return user;
};

export const listUsers = async (pagination) => {
    return userRepository.listUsers(pagination);
};

export const changeUserRole = async (actorId, targetUserId, role) => {
    if (actorId === targetUserId && role !== "ADMIN") {
        throw new AppError("Administrators cannot change their own role", 409);
    }

    let result;
    try {
        result = await userRepository.updateUserRole(targetUserId, role);
    } catch (error) {
        if (error?.code === "P2025") {
            throw new AppError("User not found", 404);
        }
        if (error?.code === "P2034") {
            throw new AppError(
                "Concurrent role update detected. Please retry the request.",
                409,
            );
        }
        throw error;
    }

    if (result.status === "not_found") {
        throw new AppError("User not found", 404);
    }

    if (result.status === "last_admin") {
        throw new AppError("The last administrator cannot be demoted", 409);
    }

    return result.user;
};

export const getUserById = async (id, authenticatedUserId) => {
    if (id !== authenticatedUserId) {
        throw new AppError("User not found", 404);
    }

    const user = await userRepository.findUserById(id);

    if (!user) {
        throw new AppError("User not found", 404);
    };

    return user;
};

export const loginUser = async (email, password) => {
    const user = await userRepository.findUserByEmail(email);

    if (!user) {
        throw new AppError("Invalid email or password", 401);
    };

    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
        throw new AppError("Invalid email or password", 401);
    };

    if (!env.ACCESS_TOKEN_SECRET) {
        throw new AppError("Authentication is not configured", 500);
    }

    const now = new Date();
    const refreshTokenExpiresAt = new Date(now.getTime() + refreshTokenLifetimeMs);
    const refreshToken = generateRefreshToken();
    const session = await userRepository.createAuthSession({
        userId: user.id,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt: refreshTokenExpiresAt,
    });

    const accessToken = generateAccessToken({
        id: user.id,
        email: user.email,
        sid: session.id,
    });

    return {
        accessToken,
        refreshToken,
        refreshTokenExpiresAt: session.expiresAt,
        user,
    };
};

export const refreshUserSession = async (refreshToken) => {
    if (!refreshToken) {
        throw new AppError("Unauthorized", 401);
    }
    if (!env.ACCESS_TOKEN_SECRET) {
        throw new AppError("Authentication is not configured", 500);
    }

    const now = new Date();
    const storedToken = await userRepository.findRefreshTokenByHash(
        hashRefreshToken(refreshToken),
    );

    if (!storedToken) {
        throw new AppError("Unauthorized", 401);
    }

    const { session } = storedToken;
    const sessionIsActive =
        session.revokedAt === null && session.expiresAt > now;

    if (storedToken.consumedAt && sessionIsActive) {
        await userRepository.revokeAuthSession({
            sessionId: session.id,
            userId: session.userId,
            now,
            reason: "REFRESH_TOKEN_REUSE",
        });
        throw new AppError("Unauthorized", 401);
    }

    if (
        storedToken.consumedAt ||
        storedToken.revokedAt ||
        storedToken.expiresAt <= now ||
        !sessionIsActive
    ) {
        throw new AppError("Unauthorized", 401);
    }

    const nextRefreshToken = generateRefreshToken();
    const rotation = await userRepository.rotateRefreshToken({
        tokenId: storedToken.id,
        sessionId: session.id,
        tokenHash: hashRefreshToken(nextRefreshToken),
        now,
    });

    if (rotation.status === "not-rotated") {
        await userRepository.revokeAuthSession({
            sessionId: session.id,
            userId: session.userId,
            now,
            reason: "REFRESH_TOKEN_REUSE",
        });
        throw new AppError("Unauthorized", 401);
    }

    if (rotation.status !== "rotated") {
        throw new AppError("Unauthorized", 401);
    }

    const accessToken = generateAccessToken({
        id: session.userId,
        email: session.user.email,
        sid: session.id,
    });

    return {
        accessToken,
        refreshToken: nextRefreshToken,
        refreshTokenExpiresAt: rotation.expiresAt,
    };
};

export const logoutUser = async (refreshToken) => {
    if (!refreshToken) {
        return;
    }

    const storedToken = await userRepository.findRefreshTokenByHash(
        hashRefreshToken(refreshToken),
    );

    if (!storedToken) {
        return;
    }

    await userRepository.revokeAuthSession({
        sessionId: storedToken.session.id,
        userId: storedToken.session.userId,
        now: new Date(),
        reason: "USER_LOGOUT",
    });
};

export const getUserSessions = async (userId, currentSessionId) => {
    const sessions = await userRepository.listActiveAuthSessions(userId, new Date());

    return sessions.map((session) => ({
        ...session,
        isCurrent: session.id === currentSessionId,
    }));
};

export const revokeUserSession = async (userId, sessionId) => {
    const revoked = await userRepository.revokeAuthSession({
        sessionId,
        userId,
        now: new Date(),
        reason: "USER_REVOKED",
    });

    if (!revoked) {
        throw new AppError("Session not found", 404);
    }
};

export const logoutAllUserSessions = async (userId) => {
    return userRepository.revokeAllAuthSessions(userId, new Date());
};