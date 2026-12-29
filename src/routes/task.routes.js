import express from "express";
import * as taskController from "../controllers/task.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";

const router = express.Router();

// Create task
router.post("/", authenticate, taskController.createTask);

// Get all tasks
router.get("/", authenticate, taskController.getAllTasks);

// Get task by ID
router.get("/:id", authenticate, taskController.getTaskById);

// Update task
router.put("/:id", authenticate, taskController.updateTask);

// Delete task
router.delete("/:id", authenticate, taskController.deleteTask);

export default router;
