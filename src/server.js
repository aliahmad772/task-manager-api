import { env } from "./config/env.js";
import { connectRedis, redisClient } from "./config/redis.js";
import { prisma } from "./config/prisma.js";

const startServer = async () => {
    await connectRedis();
    const { default: app } = await import("./app.js");
    const server = app.listen(env.PORT, () => {
        console.log(`Server is running on port ${env.PORT}`);
    });

    let shuttingDown = false;
    const shutdown = (signal) => {
        if (shuttingDown) {
            return;
        }
        shuttingDown = true;
        console.log(`Received ${signal}; shutting down`);

        server.close(async (error) => {
            if (error) {
                console.error(
                    `HTTP server shutdown failed (${error.code || error.name || "unknown"})`,
                );
                process.exitCode = 1;
            }

            if (redisClient.isOpen) {
                try {
                    await redisClient.quit();
                } catch (redisError) {
                    console.error(
                        `Redis shutdown failed (${redisError.code || redisError.name || "unknown"})`,
                    );
                    process.exitCode = 1;
                }
            }

            try {
                await prisma.$disconnect();
            } catch (databaseError) {
                console.error(
                    `Database shutdown failed (${databaseError.code || databaseError.name || "unknown"})`,
                );
                process.exitCode = 1;
            }
        });
    };

    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));
};

startServer().catch((error) => {
    console.error(
        `Failed to start server (${error.code || error.name || "unknown"})`,
    );
    process.exitCode = 1;
});