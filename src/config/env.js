import dotenv from "dotenv";
import {z} from "zod";

dotenv.config();

const envSchema = z.object({
    PORT: z.coerce.number().int().positive().default(5000),
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    ACCESS_TOKEN_SECRET: z.string().min(1).optional(),
    CLIENT_ORIGIN: z.string()
        .url()
        .default("http://localhost:5173")
        .transform((origin) => new URL(origin).origin),
    COOKIE_SAME_SITE: z.enum(["strict", "lax", "none"]).default("lax"),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().max(90).default(30),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    REDIS_URL: z.string().url().min(1, "REDIS_URL is required"),
}).refine(
    (values) =>
        values.NODE_ENV !== "production" ||
        (values.ACCESS_TOKEN_SECRET?.length ?? 0) >= 32,
    {
        path: ["ACCESS_TOKEN_SECRET"],
        message: "Production requires an access-token secret of at least 32 characters",
    },
);

const result = envSchema.safeParse(process.env);

if (!result.success) {
    console.error("Invalid enviroment variables", result.error.format());
    process.exit(1);

}

export const env = result.data;