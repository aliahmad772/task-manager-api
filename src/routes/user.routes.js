import { Router } from "express";
import * as userController from "../controllers/user.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { requireTrustedOrigin } from "../middleware/requireTrustedOrigin.js";
import {
    loginLimiter,
    refreshLimiter,
} from "../middleware/rateLimit.middleware.js";

const router = Router();

router.post("/register", userController.registerUser);
router.post(
    "/login",
    loginLimiter,
    requireTrustedOrigin,
    userController.LoginUser,
);
router.post(
    "/refresh",
    refreshLimiter,
    requireTrustedOrigin,
    userController.refreshUser,
);
router.post(
    "/logout",
    requireTrustedOrigin,
    userController.logoutUser,
);
router.post("/logout-all", authenticate, userController.logoutAllUserSessions);
router.get("/sessions", authenticate, userController.getUserSessions);
router.delete(
    "/sessions/:sessionId",
    authenticate,
    userController.revokeUserSession,
);
router.get("/:id", authenticate, userController.getUserById);

export default router;