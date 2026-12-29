import * as userService from "../services/user.service.js";
import { z } from "zod";
import { AppError } from "../utils/AppError.js";
import {
  clearRefreshTokenCookie,
  REFRESH_TOKEN_COOKIE_NAME,
  setRefreshTokenCookie,
} from "../utils/authCookie.js";

const loginSchema = z.object({
    email: z.string().email(),  
    password: z.string().min(1)
}).strict();
const registerSchema = z.object({
    name: z.string().trim().min(1),
    email: z.string().email(),
    password: z.string().min(1),
}).strict();
const sessionIdSchema = z.string().uuid();


const toPublicUser = ({ password, ...user }) => user;

export const registerUser = async (req, res, next) => {
  try {
    const result = registerSchema.safeParse(req.body);
    if (!result.success) {
      const details = result.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join(", ");
      throw new AppError(`Invalid registration data: ${details}`, 400);
    }

    const user = await userService.createUser(result.data);
    res.status(201).json({
      success: true,
      message: "User registered successfully",
      data: toPublicUser(user),
    });
  } catch (error) {
    next(error);
  }
};

export const getUserById = async (req, res, next) => {
  try {
    const user = await userService.getUserById(
      req.params.id,
      req.user.id,
    );
    res.status(200).json({
      success: true,
      message: "User retrieved successfully",
      data: toPublicUser(user),
    });
  } catch (error) {
    next(error);
  }
};

export const LoginUser = async (req, res, next) => {
    try {
        const result = loginSchema.safeParse(req.body);

        if (!result.success) {
            const details = result.error.issues
                .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
                .join(", ");
            throw new AppError(`Invalid login data: ${details}`, 400);
        }

        const {
            user,
            accessToken,
            refreshToken,
            refreshTokenExpiresAt,
        } = await userService.loginUser(
            result.data.email,
            result.data.password
        );
        setRefreshTokenCookie(res, refreshToken, refreshTokenExpiresAt);
        res.status(200).json({
            success: true,
            message: "User logged in successfully",
            data: { user: toPublicUser(user), accessToken },
        });
    } catch (error) {
        next(error);
    }
};

export const refreshUser = async (req, res, next) => {
    try {
        const result = await userService.refreshUserSession(
            req.cookies?.[REFRESH_TOKEN_COOKIE_NAME],
        );
        setRefreshTokenCookie(
            res,
            result.refreshToken,
            result.refreshTokenExpiresAt,
        );
        res.status(200).json({
            success: true,
            message: "Access token refreshed successfully",
            data: { accessToken: result.accessToken },
        });
    } catch (error) {
        if (error?.statusCode === 401) {
            clearRefreshTokenCookie(res);
        }
        next(error);
    }
};

export const logoutUser = async (req, res, next) => {
    try {
        await userService.logoutUser(req.cookies?.[REFRESH_TOKEN_COOKIE_NAME]);
        clearRefreshTokenCookie(res);
        res.status(200).json({
            success: true,
            message: "User logged out successfully",
        });
    } catch (error) {
        next(error);
    }
};

export const logoutAllUserSessions = async (req, res, next) => {
    try {
        await userService.logoutAllUserSessions(req.user.id);
        clearRefreshTokenCookie(res);
        res.status(200).json({
            success: true,
            message: "All sessions revoked successfully",
        });
    } catch (error) {
        next(error);
    }
};

export const getUserSessions = async (req, res, next) => {
    try {
        const sessions = await userService.getUserSessions(
            req.user.id,
            req.user.sessionId,
        );
        res.status(200).json({
            success: true,
            message: "Sessions retrieved successfully",
            data: sessions,
        });
    } catch (error) {
        next(error);
    }
};

export const revokeUserSession = async (req, res, next) => {
    try {
        const sessionIdResult = sessionIdSchema.safeParse(req.params.sessionId);
        if (!sessionIdResult.success) {
            throw new AppError("Invalid session ID", 400);
        }

        await userService.revokeUserSession(req.user.id, req.params.sessionId);
        if (req.params.sessionId === req.user.sessionId) {
            clearRefreshTokenCookie(res);
        }
        res.status(200).json({
            success: true,
            message: "Session revoked successfully",
        });
    } catch (error) {
        next(error);
    }
};