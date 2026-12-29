import express from "express";
import cookieParser from "cookie-parser";
import healthRoutes from "./routes/health.routes.js";
import { requestLogger } from "./middleware/requestLogger.js";
import {notFound} from "./middleware/notfound.js"
import {errorHandler} from "./middleware/errorHandler.js";
import userRoutes from "./routes/user.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import taskroutes from "./routes/task.routes.js";
import helmet from "helmet";
import cors from "cors";
import { generalRateLimiter } from "./middleware/rateLimit.middleware.js";
import { env } from "./config/env.js";

const app = express();

app.use(helmet());
app.use(generalRateLimiter);
app.use(
    cors({
        origin: env.CLIENT_ORIGIN,
        credentials: true,
    })
);
app.use(express.json());
app.use(cookieParser());
app.use(requestLogger);

app.use("/api", healthRoutes);

app.use("/api/users", userRoutes);
app.use("/api/admin", adminRoutes);

app.use("/api/tasks", taskroutes);


app.use(notFound);

app.use(errorHandler);

export default app;

