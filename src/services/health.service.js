import { checkDatabaseConnection } from "../repositories/health.repository.js";

export const getHealthStatus = async () => {
  const databaseConnected = await checkDatabaseConnection();

  return {
    success: true,
    message: "Task manager api is running",
    data: {
      databaseConnected,
    },
  };
};
