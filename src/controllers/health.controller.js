import * as healthService from "../services/health.service.js";

export const getHealth = async (req, res, next) => {
  try {
    const health = await healthService.getHealthStatus();

    res.status(200).json({
      success: true,
      data: health,
    });
  } catch (error) {
    next(error);
  }
};