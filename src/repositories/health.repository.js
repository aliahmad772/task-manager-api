import { prisma } from "../config/prisma.js";

export const checkDatabaseConnection = async () => {
  await prisma.$queryRaw`SELECT 1`;

  return true;
};