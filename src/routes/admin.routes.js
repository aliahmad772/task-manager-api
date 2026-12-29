import { Router } from "express";
import * as adminController from "../controllers/admin.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { requireRole } from "../middleware/requireRole.middleware.js";

const router = Router();

router.use(authenticate, requireRole("ADMIN"));

router.get("/users", adminController.listUsers);
router.patch("/users/:id/role", adminController.updateUserRole);

export default router;
