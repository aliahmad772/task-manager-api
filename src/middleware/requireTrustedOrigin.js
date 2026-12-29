import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";

export const requireTrustedOrigin = (req, res, next) => {
    if (req.get("origin") !== env.CLIENT_ORIGIN) {
        return next(new AppError("Untrusted request origin", 403));
    }

    next();
};
