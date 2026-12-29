import { z } from "zod";
import { prisma } from "../src/config/prisma.js";

const emailResult = z.string().email().safeParse(process.argv[2]);

if (!emailResult.success) {
    console.error("Usage: npm run promote-admin -- <registered-user-email>");
    process.exitCode = 1;
} else {
    try {
        const user = await prisma.user.update({
            where: { email: emailResult.data },
            data: { role: "ADMIN" },
            select: {
                id: true,
                email: true,
                role: true,
            },
        });

        console.log(`Granted ADMIN role to ${user.email}.`);
    } catch (error) {
        if (error?.code === "P2025") {
            console.error("No registered user exists with that email.");
        } else {
            console.error("Admin promotion failed; check the database and migration state.");
        }
        process.exitCode = 1;
    } finally {
        await prisma.$disconnect();
    }
}
