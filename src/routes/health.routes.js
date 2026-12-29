import {Router} from "express";
import {env} from "../config/env.js";
import { getHealth } from "../controllers/health.controller.js";

const router = Router();

router.get("/health", getHealth);

router.get("/test-error", (req, res, next) => {
    next(new Error("Something went wrong!"))
})

export default router;